import "server-only";
import {
  maskAccountId,
  parseOcc,
  underlyingForRoot,
  type BrokerOrder,
  type ChainOption,
  type OrderParams,
  type Position,
  type Quote,
  type TradierAccountKind,
} from "../tradier-orders";
import type { TradierGroup } from "../tradier-groups";
import type { Balances, PreviewCost } from "../tradier-orders-api";

/**
 * Server-only client for Tradier, for the two accounts the Trading orders
 * page can use:
 *  - "live": the LIVE account "Suresh Tradier Live" on api.tradier.com (real
 *    money); settings TRADIER_ACCESS_TOKEN and TRADIER_ACCOUNT_ID;
 *  - "paper": a Tradier sandbox (paper) account on sandbox.tradier.com
 *    (simulated fills, prices 15 minutes delayed); settings
 *    TRADIER_PAPER_ACCESS_TOKEN and TRADIER_PAPER_ACCOUNT_ID.
 * Every function names its account; nothing defaults to live. The browser
 * never talks to Tradier and never sees a token: it calls this app's own
 * routes (src/app/admin/trading/orders/api/*), which call this.
 *
 * Settings are secret: never logged, never put in a URL, never shown (the
 * account id appears on screen masked). Do not regenerate the live token in
 * Tradier's dashboard without also giving it to the separate trading app,
 * which uses the same account's token.
 *
 * Every reply is checked the way Tradier needs (learned in real trading):
 *  - a refusal can come back as HTTP 200 with {"errors":{"error":[...]}};
 *  - a rate limit is HTTP 429 or HTTP 400 with a plain-text "Quota Violation";
 *  - a flat account answers {"positions":"null"}, and a single position or
 *    order comes as an object instead of an array;
 *  - a read that fails is unknown, never empty: callers get ok:false, never [].
 * The live token is shared with that app's automated strategies, so on a rate
 * limit this instance backs off (seconds, growing) before asking again.
 */

export interface TradierAccountInfo {
  baseUrl: string;
  label: string;
  tokenVar: string;
  accountVar: string;
}

export const TRADIER_ACCOUNTS: Record<TradierAccountKind, TradierAccountInfo> = {
  live: { baseUrl: "https://api.tradier.com", label: "Suresh Tradier Live", tokenVar: "TRADIER_ACCESS_TOKEN", accountVar: "TRADIER_ACCOUNT_ID" },
  paper: { baseUrl: "https://sandbox.tradier.com", label: "Suresh Tradier Paper", tokenVar: "TRADIER_PAPER_ACCESS_TOKEN", accountVar: "TRADIER_PAPER_ACCOUNT_ID" },
};

const READ_TIMEOUT_MS = 10_000;
const ORDER_TIMEOUT_MS = 15_000;
/** GET /orders is read in pages of this size, oldest first, until a short page. */
const ORDER_PAGE_SIZE = 1000;
const MAX_ORDER_PAGES = 10;

export type TradierFailureKind = "not-configured" | "rate-limit" | "refused" | "unreachable" | "timeout" | "bad-reply";

/** `notSent`: nothing reached Tradier (not configured, or this instance is still backing off), so the outcome is certain. */
export type TradierFailure = { ok: false; kind: TradierFailureKind; error: string; status: number | null; retryAfterMs?: number; notSent?: true };
export type TradierResult<T> = { ok: true; value: T } | TradierFailure;

function readConfig(account: TradierAccountKind): { token: string; accountId: string; baseUrl: string } | null {
  const info = TRADIER_ACCOUNTS[account];
  const token = process.env[info.tokenVar]?.trim();
  const accountId = process.env[info.accountVar]?.trim();
  return token && accountId ? { token, accountId, baseUrl: info.baseUrl } : null;
}

export function isTradierConfigured(account: TradierAccountKind): boolean {
  return readConfig(account) !== null;
}

/** The account id as the page may show it: "…1234". */
export function maskedTradierAccount(account: TradierAccountKind): string {
  return maskAccountId(readConfig(account)?.accountId);
}

export function notConfiguredMessage(account: TradierAccountKind): string {
  const info = TRADIER_ACCOUNTS[account];
  return `The ${account === "live" ? "LIVE" : "paper"} account is not set up: ${info.tokenVar} and ${info.accountVar} are not both set.`;
}

function notConfigured(account: TradierAccountKind): TradierFailure {
  return { ok: false, kind: "not-configured", error: notConfiguredMessage(account), status: null, notSent: true };
}

// ---------------------------------------------------------------- Rate-limit backoff (per server instance, per account)

/** Market data, account reads and order writes are backed off separately. */
export type TradierLane = "market" | "account" | "trade";

const backoff = new Map<string, { until: number; delay: number }>();

function backoffState(account: TradierAccountKind, lane: TradierLane): { until: number; delay: number } {
  const key = `${account}:${lane}`;
  let state = backoff.get(key);
  if (!state) {
    state = { until: 0, delay: 0 };
    backoff.set(key, state);
  }
  return state;
}

function noteRateLimit(account: TradierAccountKind, lane: TradierLane): number {
  const state = backoffState(account, lane);
  state.delay = Math.min(Math.max(state.delay * 2, 2_000), 60_000);
  state.until = Date.now() + state.delay;
  return state.delay;
}

function noteSuccess(account: TradierAccountKind, lane: TradierLane): void {
  const state = backoffState(account, lane);
  state.delay = 0;
  state.until = 0;
}

/** For tests: forget any backoff. */
export function resetTradierBackoff(): void {
  backoff.clear();
}

// ---------------------------------------------------------------- Request

/** Keeps the account id out of any text shown or logged. */
function scrub(text: string, accountId: string): string {
  return accountId ? text.split(accountId).join(maskAccountId(accountId)) : text;
}

function errorsText(errors: unknown): string | null {
  if (!errors || typeof errors !== "object") return typeof errors === "string" && errors ? errors : null;
  const list = (errors as { error?: unknown }).error;
  const messages = (Array.isArray(list) ? list : [list]).filter((m) => typeof m === "string" && m.trim()) as string[];
  return messages.length > 0 ? messages.join(" ") : "Tradier refused the request.";
}

interface RequestOptions {
  query?: Record<string, string>;
  form?: OrderParams;
  timeoutMs?: number;
}

async function request(
  account: TradierAccountKind,
  lane: TradierLane,
  method: "GET" | "POST" | "PUT" | "DELETE",
  path: string,
  options: RequestOptions = {},
): Promise<TradierResult<Record<string, unknown>>> {
  const config = readConfig(account);
  if (!config) return notConfigured(account);
  const tokenVar = TRADIER_ACCOUNTS[account].tokenVar;

  const wait = backoffState(account, lane).until - Date.now();
  if (wait > 0) {
    return { ok: false, kind: "rate-limit", error: `Tradier is rate-limiting this account; waiting ${Math.ceil(wait / 1000)} s before asking again.`, status: 429, retryAfterMs: wait, notSent: true };
  }

  const resolvedPath = path.replace("{account}", encodeURIComponent(config.accountId));
  const query = options.query ? `?${new URLSearchParams(options.query).toString()}` : "";
  const headers: Record<string, string> = { Authorization: `Bearer ${config.token}`, Accept: "application/json" };
  let body: string | undefined;
  if (options.form) {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    body = new URLSearchParams(options.form).toString();
  }

  let response: Response;
  try {
    response = await fetch(`${config.baseUrl}${resolvedPath}${query}`, {
      method,
      headers,
      body,
      signal: AbortSignal.timeout(options.timeoutMs ?? READ_TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : "Error";
    // Only the error's name is logged: never the headers (token) or the account id.
    console.error(`Tradier (${account}) ${method} ${path} failed: ${name}`);
    if (name === "TimeoutError" || name === "AbortError") {
      return { ok: false, kind: "timeout", error: "Tradier did not answer in time.", status: null };
    }
    return { ok: false, kind: "unreachable", error: "Could not reach Tradier.", status: null };
  }

  const text = await response.text();
  if (response.status === 429 || /quota violation/i.test(text)) {
    const delay = noteRateLimit(account, lane);
    return { ok: false, kind: "rate-limit", error: "Tradier is rate-limiting this account right now. Try again in a few seconds.", status: response.status, retryAfterMs: delay };
  }

  // Deleting a position group is answered with "204 No Content".
  if (response.status === 204) {
    noteSuccess(account, lane);
    return { ok: true, value: {} };
  }

  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!json || typeof json !== "object") {
    console.error(`Tradier (${account}) ${method} ${path} sent a non-JSON reply (status ${response.status}): ${scrub(text.slice(0, 200), config.accountId)}`);
    if (response.status === 401) return { ok: false, kind: "refused", error: `Tradier rejected the access token (${tokenVar}).`, status: 401 };
    const plain = text.trim() && text.length < 300 && !/<html/i.test(text) ? `: ${scrub(text.trim(), config.accountId)}` : "";
    return { ok: false, kind: response.ok ? "bad-reply" : "refused", error: `Tradier sent an unexpected reply (status ${response.status})${plain}`, status: response.status };
  }

  const record = json as Record<string, unknown>;
  // A refusal can arrive with HTTP 200.
  if ("errors" in record && record.errors) {
    return { ok: false, kind: "refused", error: scrub(errorsText(record.errors) ?? "Tradier refused the request.", config.accountId), status: response.status };
  }
  if (!response.ok) {
    const fault = (record.fault as { faultstring?: unknown } | undefined)?.faultstring;
    const message =
      response.status === 401
        ? `Tradier rejected the access token (${tokenVar}).`
        : typeof fault === "string" && fault
          ? scrub(fault, config.accountId)
          : `Tradier refused the request (status ${response.status}).`;
    return { ok: false, kind: "refused", error: message, status: response.status };
  }

  noteSuccess(account, lane);
  return { ok: true, value: record };
}

// ---------------------------------------------------------------- Normalising Tradier's shapes

/** null, "null", a single object or an array -> an array. */
export function asArray<T = Record<string, unknown>>(value: unknown): T[] {
  if (value === null || value === undefined || value === "null" || value === "") return [];
  return (Array.isArray(value) ? value : [value]) as T[];
}

function num(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function str(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : typeof value === "number" ? String(value) : null;
}

function badReply(what: string): TradierFailure {
  return { ok: false, kind: "bad-reply", error: `Tradier's reply had no ${what}.`, status: 200 };
}

function toChainOption(raw: Record<string, unknown>): ChainOption | null {
  const symbol = str(raw.symbol);
  const occ = symbol ? parseOcc(symbol) : null;
  const strike = num(raw.strike) ?? occ?.strike ?? null;
  const right = raw.option_type === "call" || raw.option_type === "put" ? raw.option_type : occ?.right;
  if (!symbol || !occ || strike === null || !right) return null;
  const root = str(raw.root_symbol) ?? occ.root;
  return {
    symbol,
    root,
    underlying: str(raw.underlying) ?? underlyingForRoot(root),
    strike,
    right,
    expiration: str(raw.expiration_date) ?? occ.expiration,
    bid: num(raw.bid),
    ask: num(raw.ask),
    last: num(raw.last),
    delta: num((raw.greeks as Record<string, unknown> | null | undefined)?.delta),
  };
}

function toQuote(raw: Record<string, unknown>): Quote | null {
  const symbol = str(raw.symbol);
  if (!symbol) return null;
  return {
    symbol,
    description: str(raw.description),
    last: num(raw.last),
    bid: num(raw.bid),
    ask: num(raw.ask),
    change: num(raw.change),
    changePercent: num(raw.change_percentage),
    open: num(raw.open),
    high: num(raw.high),
    low: num(raw.low),
    volume: num(raw.volume),
    prevClose: num(raw.prevclose),
  };
}

function toPosition(raw: Record<string, unknown>): Position | null {
  const symbol = str(raw.symbol);
  const quantity = num(raw.quantity);
  if (!symbol || quantity === null) return null;
  return { symbol, quantity, costBasis: num(raw.cost_basis) ?? 0, dateAcquired: str(raw.date_acquired) };
}

export function toBrokerOrder(raw: Record<string, unknown>): BrokerOrder {
  return {
    id: str(raw.id) ?? "",
    status: str(raw.status) ?? "unknown",
    class: str(raw.class) ?? "",
    symbol: str(raw.symbol),
    optionSymbol: str(raw.option_symbol),
    side: str(raw.side),
    quantity: num(raw.quantity),
    type: str(raw.type),
    price: num(raw.price),
    stop: num(raw.stop_price) ?? num(raw.stop),
    duration: str(raw.duration),
    avgFillPrice: num(raw.avg_fill_price),
    execQuantity: num(raw.exec_quantity),
    createDate: str(raw.create_date),
    transactionDate: str(raw.transaction_date),
    tag: str(raw.tag),
    reason: str(raw.reason_description),
    strategy: str(raw.strategy),
    legs: asArray(raw.leg).map((leg) => toBrokerOrder(leg)),
  };
}

// ---------------------------------------------------------------- Market data

/** Expiration dates (YYYY-MM-DD) of a symbol's options, all roots included. A symbol without options gives []. */
export async function getExpirations(account: TradierAccountKind, symbol: string): Promise<TradierResult<string[]>> {
  const result = await request(account, "market", "GET", "/v1/markets/options/expirations", { query: { symbol, includeAllRoots: "true" } });
  if (!result.ok) return result;
  if (!("expirations" in result.value)) return badReply("expirations");
  const expirations = result.value.expirations as { date?: unknown } | null | string;
  const dates = typeof expirations === "object" && expirations ? asArray<string>(expirations.date) : [];
  return { ok: true, value: dates.filter((d) => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d)) };
}

/** One expiration's chain with greeks (both sides). */
export async function getChain(account: TradierAccountKind, symbol: string, expiration: string): Promise<TradierResult<ChainOption[]>> {
  const result = await request(account, "market", "GET", "/v1/markets/options/chains", { query: { symbol, expiration, greeks: "true" } });
  if (!result.ok) return result;
  if (!("options" in result.value)) return badReply("option chain");
  const options = result.value.options as { option?: unknown } | null | string;
  const list = typeof options === "object" && options ? asArray(options.option) : [];
  return { ok: true, value: list.map(toChainOption).filter((o): o is ChainOption => o !== null) };
}

/** Quotes for stocks, indexes or OCC option symbols (a long list goes as a form POST). Unknown symbols are left out. */
export async function getQuotes(account: TradierAccountKind, symbols: string[]): Promise<TradierResult<Quote[]>> {
  const unique = [...new Set(symbols.filter(Boolean))];
  if (unique.length === 0) return { ok: true, value: [] };
  const joined = unique.join(",");
  const result =
    unique.length > 30
      ? await request(account, "market", "POST", "/v1/markets/quotes", { form: { symbols: joined } })
      : await request(account, "market", "GET", "/v1/markets/quotes", { query: { symbols: joined } });
  if (!result.ok) return result;
  if (!("quotes" in result.value)) return badReply("quotes");
  const quotes = result.value.quotes as { quote?: unknown } | null | string;
  const list = typeof quotes === "object" && quotes ? asArray(quotes.quote) : [];
  return { ok: true, value: list.map(toQuote).filter((q): q is Quote => q !== null) };
}

// ---------------------------------------------------------------- Account

export type TradierBalances = Balances;

export async function getBalances(account: TradierAccountKind): Promise<TradierResult<TradierBalances>> {
  const result = await request(account, "account", "GET", "/v1/accounts/{account}/balances");
  if (!result.ok) return result;
  const balances = result.value.balances as Record<string, Record<string, unknown> | unknown> | undefined;
  if (!balances || typeof balances !== "object") return badReply("balances");
  const part = (key: string) => (balances[key] && typeof balances[key] === "object" ? (balances[key] as Record<string, unknown>) : null);
  return {
    ok: true,
    value: {
      accountType: str(balances.account_type),
      optionBuyingPower: num(part("margin")?.option_buying_power) ?? num(part("pdt")?.option_buying_power) ?? num(part("cash")?.cash_available),
      totalEquity: num(balances.total_equity),
    },
  };
}

/** Every position. A flat account is [] only when Tradier says so ("null"); a failed read is ok:false. */
export async function getPositions(account: TradierAccountKind): Promise<TradierResult<Position[]>> {
  const result = await request(account, "account", "GET", "/v1/accounts/{account}/positions");
  if (!result.ok) return result;
  if (!("positions" in result.value)) return badReply("positions");
  const positions = result.value.positions as { position?: unknown } | null | string;
  if (positions === null || positions === "null") return { ok: true, value: [] };
  if (typeof positions !== "object" || !("position" in positions)) return badReply("positions");
  return { ok: true, value: asArray(positions.position).map(toPosition).filter((p): p is Position => p !== null) };
}

/** The account's position groups (names on Tradier's Positions screen), the automated strategies' ones included. */
export async function getPositionGroups(account: TradierAccountKind): Promise<TradierResult<TradierGroup[]>> {
  const result = await request(account, "account", "GET", "/v1/accounts/{account}/position-groups");
  if (!result.ok) return result;
  if (!("position-groups" in result.value)) return badReply("position groups");
  const groups = asArray(result.value["position-groups"]).map((raw) => ({
    id: str(raw.id) ?? "",
    label: str(raw.label) ?? "",
    symbols: asArray<unknown>(raw.symbols).filter((s): s is string => typeof s === "string"),
  }));
  return { ok: true, value: groups.filter((group) => /^\d+$/.test(group.id)) };
}

/** Makes a group. Tradier refuses it as a whole when the name is used or a contract is in another group already. */
export async function createPositionGroup(account: TradierAccountKind, label: string, symbols: string[]): Promise<TradierResult<null>> {
  const result = await request(account, "account", "POST", "/v1/accounts/{account}/position-groups", { form: { label, symbols: symbols.join(",") } });
  return result.ok ? { ok: true, value: null } : result;
}

/** Removes a group: only the name goes, its positions stay as they are. */
export async function deletePositionGroup(account: TradierAccountKind, id: string): Promise<TradierResult<null>> {
  const result = await request(account, "account", "DELETE", `/v1/accounts/{account}/position-groups/${encodeURIComponent(id)}`);
  return result.ok ? { ok: true, value: null } : result;
}

/** Today's orders, tags included, read in pages (oldest first) until a short page. Any failed page fails the whole read. */
export async function listOrders(account: TradierAccountKind): Promise<TradierResult<BrokerOrder[]>> {
  const all: BrokerOrder[] = [];
  for (let page = 1; page <= MAX_ORDER_PAGES; page++) {
    const result = await request(account, "account", "GET", "/v1/accounts/{account}/orders", {
      query: { includeTags: "true", limit: String(ORDER_PAGE_SIZE), page: String(page) },
    });
    if (!result.ok) return result;
    if (!("orders" in result.value)) return badReply("orders");
    const orders = result.value.orders as { order?: unknown } | null | string;
    const list = typeof orders === "object" && orders ? asArray(orders.order).map((o) => toBrokerOrder(o)) : [];
    all.push(...list);
    if (list.length < ORDER_PAGE_SIZE) break;
  }
  return { ok: true, value: all };
}

export async function getOrder(account: TradierAccountKind, id: string): Promise<TradierResult<BrokerOrder>> {
  const result = await request(account, "account", "GET", `/v1/accounts/{account}/orders/${encodeURIComponent(id)}`, { query: { includeTags: "true" } });
  if (!result.ok) return result;
  const order = result.value.order;
  if (!order || typeof order !== "object") return badReply("order");
  return { ok: true, value: toBrokerOrder(order as Record<string, unknown>) };
}

// ---------------------------------------------------------------- Orders

/** What Tradier's dry run says an order costs; nothing is placed. */
export type OrderPreview = PreviewCost;

export async function previewOrder(account: TradierAccountKind, params: OrderParams): Promise<TradierResult<OrderPreview>> {
  const result = await request(account, "trade", "POST", "/v1/accounts/{account}/orders", { form: { ...params, preview: "true" }, timeoutMs: ORDER_TIMEOUT_MS });
  if (!result.ok) return result;
  const order = result.value.order as Record<string, unknown> | undefined;
  if (!order || typeof order !== "object") return badReply("preview");
  if (order.result === false) return { ok: false, kind: "refused", error: "Tradier's preview did not accept this order.", status: 200 };
  return {
    ok: true,
    value: {
      cost: num(order.cost),
      orderCost: num(order.order_cost),
      commission: num(order.commission),
      fees: num(order.fees),
      marginChange: num(order.margin_change),
      optionRequirement: num(order.option_requirement),
      dayTrades: num(order.day_trades),
      strategy: str(order.strategy),
    },
  };
}

/** Places an order. ok:false with kind "timeout", "unreachable", "bad-reply" or "rate-limit" means the outcome must be looked up by tag. */
export async function placeOrder(account: TradierAccountKind, params: OrderParams): Promise<TradierResult<{ id: string; status: string | null }>> {
  const result = await request(account, "trade", "POST", "/v1/accounts/{account}/orders", { form: params, timeoutMs: ORDER_TIMEOUT_MS });
  if (!result.ok) return result;
  const order = result.value.order as Record<string, unknown> | undefined;
  const id = order ? str(order.id) : null;
  if (!id) return badReply("order id");
  return { ok: true, value: { id, status: str(order?.status) } };
}

export async function modifyOrder(account: TradierAccountKind, id: string, params: OrderParams): Promise<TradierResult<{ status: string | null }>> {
  const result = await request(account, "trade", "PUT", `/v1/accounts/{account}/orders/${encodeURIComponent(id)}`, { form: params, timeoutMs: ORDER_TIMEOUT_MS });
  if (!result.ok) return result;
  return { ok: true, value: { status: str((result.value.order as Record<string, unknown> | undefined)?.status) } };
}

export async function cancelOrder(account: TradierAccountKind, id: string): Promise<TradierResult<{ status: string | null }>> {
  const result = await request(account, "trade", "DELETE", `/v1/accounts/{account}/orders/${encodeURIComponent(id)}`, { timeoutMs: ORDER_TIMEOUT_MS });
  if (!result.ok) return result;
  return { ok: true, value: { status: str((result.value.order as Record<string, unknown> | undefined)?.status) } };
}
