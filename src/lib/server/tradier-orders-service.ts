import "server-only";
import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import type { AdminUser } from "../accounts";
import { adminActor } from "../audit";
import { easternDay, todayEastern } from "../time";
import { planOrderGroups } from "../tradier-groups";
import {
  FOREIGN_WARNING,
  type AccountResponse,
  type ActionResponse,
  type ApiFailure,
  type AttemptRow,
  type ChainResponse,
  type GroupsResponse,
  type MarketResponse,
  type OrderRow,
  type PositionRow,
  type QuotesResponse,
  type SubmitResponse,
} from "../tradier-orders-api";
import {
  buildModifyParams,
  buildOrderParams,
  closingLegs,
  contractLabel,
  describeTicket,
  editBlockedReason,
  editProblems,
  findHeldConflicts,
  immediateLegs,
  isAccountKind,
  isFinalStatus,
  isOpeningSide,
  isOptionSymbol,
  isPendingStatus,
  makeTag,
  midPrice,
  multilegNetFill,
  multilegTitle,
  multiplierFor,
  openFills,
  orderLegs,
  ownedPart,
  ownOrderPnl,
  round2,
  sideSign,
  splitByOrder,
  ticketProblems,
  ticketSymbols,
  unrealizedPnl,
  workingCloses,
  type BrokerOrder,
  type OrderEdit,
  type OrderFill,
  type OrderPnl,
  type Position,
  type Ticket,
  type TradierAccountKind,
} from "../tradier-orders";
import { recordAudit } from "./audit-store";
import { requireAdminPermission } from "./auth";
import * as tradier from "./tradier";
import {
  addLogEntry,
  ledgerQuantities,
  orderFills,
  ownTags,
  readOrderLog,
  reconcileOrderLog,
  updateLogEntry,
  type OrderLog,
} from "./tradier-order-log";

/**
 * What the Trading orders routes do, on the Tradier account each request
 * names: the LIVE account (shared with another app's automated strategies) or
 * the paper (sandbox) account. On either:
 *  - nothing here runs by itself; every order, edit or cancel is one admin's
 *    confirmed click (closing several ticked positions lists every order in
 *    one confirmation, then sends them one by one through the same checks);
 *  - a position is never closed twice: what this page's working orders are
 *    already closing cannot be closed again;
 *  - positions are read fresh before every order, and an order that would
 *    reduce or flip a position this page did not open is refused unless the
 *    admin ticked the warning;
 *  - edits, cancels and closes are only allowed on this page's own orders and
 *    positions (checked here, not only hidden on the page);
 *  - an intent record is written before an order is sent, and a lost reply is
 *    looked up by its tag instead of sending again;
 *  - a failed read is reported as unknown, never as empty, and never acted on.
 * Each account has its own order log, so ownership never crosses accounts.
 */

type Result<T> = { status: number; body: T | ApiFailure };

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

export function respond<T>(result: Result<T>): NextResponse {
  return json(result.body, result.status);
}

function fail(status: number, error: string, extra: Partial<ApiFailure> = {}): Result<never> {
  return { status, body: { ok: false, error, ...extra } };
}

function fromTradier(failure: tradier.TradierFailure, prefix = ""): Result<never> {
  const status =
    failure.kind === "rate-limit" ? 429 : failure.kind === "not-configured" ? 503 : failure.kind === "refused" ? 422 : failure.kind === "timeout" ? 504 : 502;
  return fail(status, `${prefix}${failure.error}`, { kind: failure.kind, ...(failure.retryAfterMs ? { retryAfterMs: failure.retryAfterMs } : {}) });
}

/** "Paper: " in front of audit lines about the paper account. */
function accountPrefix(account: TradierAccountKind): string {
  return account === "paper" ? "Paper account: " : "";
}

/**
 * Every route: a signed-in Master Admin, the account named (?account=live or
 * ?account=paper; there is no default) and set up, and for a change a
 * same-site request (the session cookie is SameSite=Strict too).
 */
export async function guardRequest(
  request: NextRequest,
  options: { mutation: boolean },
): Promise<{ admin: AdminUser; account: TradierAccountKind } | { response: NextResponse }> {
  const admin = await requireAdminPermission("trading.orders");
  if (!admin) return { response: json({ ok: false, error: "Your session has ended. Sign in again as a Master Admin." }, 401) };
  if (options.mutation) {
    const site = request.headers.get("sec-fetch-site");
    const origin = request.headers.get("origin");
    let sameHost = true;
    if (origin) {
      try {
        sameHost = new URL(origin).host === request.headers.get("host");
      } catch {
        sameHost = false;
      }
    }
    if ((site && site !== "same-origin") || !sameHost) {
      return { response: json({ ok: false, error: "Refused: the request did not come from this site." }, 403) };
    }
  }
  const account = request.nextUrl.searchParams.get("account");
  if (!isAccountKind(account)) {
    return { response: json({ ok: false, error: "Refused: the request did not say which account (paper or live) it is for." }, 400) };
  }
  if (!tradier.isTradierConfigured(account)) {
    return { response: json({ ok: false, kind: "not-configured", error: tradier.notConfiguredMessage(account) }, 503) };
  }
  return { admin, account };
}

const SYMBOL_RE = /^[A-Z][A-Z0-9./-]{0,9}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function cleanSymbol(value: string | null): string | null {
  const symbol = (value ?? "").trim().toUpperCase();
  return SYMBOL_RE.test(symbol) ? symbol : null;
}

export function cleanDate(value: string | null): string | null {
  return value && DATE_RE.test(value) ? value : null;
}

// ---------------------------------------------------------------- Market data

export async function marketInfo(account: TradierAccountKind, symbol: string): Promise<Result<MarketResponse>> {
  const [expirations, quotes] = await Promise.all([tradier.getExpirations(account, symbol), tradier.getQuotes(account, [symbol])]);
  if (!expirations.ok) return fromTradier(expirations, "Could not read Tradier: ");
  return {
    status: 200,
    body: { ok: true, symbol, expirations: expirations.value, quote: quotes.ok ? (quotes.value.find((q) => q.symbol === symbol) ?? null) : null },
  };
}

export async function chainInfo(account: TradierAccountKind, symbol: string, expiration: string): Promise<Result<ChainResponse>> {
  const [chain, quotes] = await Promise.all([tradier.getChain(account, symbol, expiration), tradier.getQuotes(account, [symbol])]);
  if (!chain.ok) return fromTradier(chain, "Could not read Tradier: ");
  return {
    status: 200,
    body: {
      ok: true,
      symbol,
      expiration,
      options: chain.value,
      quote: quotes.ok ? (quotes.value.find((q) => q.symbol === symbol) ?? null) : null,
      at: new Date().toISOString(),
    },
  };
}

export async function quotesInfo(account: TradierAccountKind, symbols: string[]): Promise<Result<QuotesResponse>> {
  const quotes = await tradier.getQuotes(account, symbols);
  if (!quotes.ok) return fromTradier(quotes, "Could not read Tradier: ");
  return { status: 200, body: { ok: true, quotes: quotes.value, at: new Date().toISOString() } };
}

// ---------------------------------------------------------------- Account snapshot

/** This page's unfinished orders that are not on today's list (e.g. a GTC order from an earlier day): a few are looked up one by one. */
async function earlierOwnOrders(account: TradierAccountKind, today: BrokerOrder[]): Promise<BrokerOrder[]> {
  const { log } = await readOrderLog(account);
  const listed = new Set(today.map((o) => o.id));
  const listedTags = new Set(today.map((o) => o.tag).filter(Boolean));
  const missing = log.entries
    .filter((e) => (e.action === "place" || e.action === "close") && e.orderId && !listed.has(e.orderId) && !(e.tag && listedTags.has(e.tag)))
    .filter((e) => !isFinalStatus(e.status) && e.status !== "refused" && e.status !== "not-placed")
    .slice(-3);
  const found: BrokerOrder[] = [];
  for (const entry of missing) {
    const result = await tradier.getOrder(account, entry.orderId as string);
    if (result.ok) found.push(result.value);
  }
  return found;
}

function retryAfter(...results: ({ ok: boolean; retryAfterMs?: number } | null)[]): number | null {
  const waits = results.map((r) => (r && !r.ok ? (r.retryAfterMs ?? 0) : 0)).filter((w) => w > 0);
  return waits.length > 0 ? Math.max(...waits) : null;
}

/** Every contract an order's legs touch. */
function orderSymbols(order: BrokerOrder): string[] {
  const legs = order.legs.length > 0 ? order.legs : [order];
  return legs.map((leg) => leg.optionSymbol ?? leg.symbol ?? "").filter(Boolean);
}

/**
 * How many of this page's part of a held position may still be closed: not
 * what a working order is closing already, and short stock not at all.
 */
function closableCount(symbol: string, own: number, working: Record<string, number>): number {
  if (!isOptionSymbol(symbol) && own < 0) return 0;
  return Math.max(0, Math.abs(own) - (working[symbol] ?? 0));
}

/** What the Close button of one of this page's own orders closes: the legs it opened that are still open, at most this page's part of what is held. */
function closableOf(pnl: OrderPnl | undefined, positions: Position[] | null, ledger: Record<string, number>, working: Record<string, number>): OrderRow["closable"] {
  if (!pnl || !positions) return [];
  return pnl.open.flatMap(({ symbol, quantity }) => {
    const own = ownedPart(positions.find((p) => p.symbol === symbol)?.quantity ?? 0, ledger[symbol]);
    if (Math.sign(own) !== Math.sign(quantity)) return [];
    const count = Math.min(Math.abs(quantity), closableCount(symbol, own, working));
    return count > 0 ? [{ symbol, quantity: Math.sign(quantity) * count }] : [];
  });
}

/** What an order on today's list did to each contract. */
function fillsOfOrder(order: BrokerOrder): OrderFill[] {
  const legs = order.legs.length > 0 ? order.legs : [order];
  return Object.entries(orderFills(order)).map(([symbol, quantity]) => ({
    orderId: order.id,
    symbol,
    quantity,
    opens: legs.some((leg) => (leg.optionSymbol ?? leg.symbol) === symbol && leg.side !== null && isOpeningSide(leg.side) && sideSign(leg.side) === Math.sign(quantity)),
    at: Date.parse(order.transactionDate ?? order.createDate ?? "") || 0,
  }));
}

/** The same for this page's orders that are no longer on today's list (earlier days), from its log. */
function fillsOfEarlierOrders(log: OrderLog, today: BrokerOrder[]): OrderFill[] {
  const listed = new Set(today.map((order) => order.id));
  return log.entries.flatMap((entry) => {
    const { orderId } = entry;
    if ((entry.action !== "place" && entry.action !== "close") || !orderId || listed.has(orderId)) return [];
    return Object.entries(entry.applied).map(([symbol, quantity]) => ({
      orderId,
      symbol,
      quantity,
      opens: entry.action === "place" && !(entry.kind === "stock" && quantity < 0),
      at: Date.parse(entry.at) || 0,
    }));
  });
}

function orderRow(order: BrokerOrder, own: boolean, pnl: OrderPnl | null, closable: OrderRow["closable"]): OrderRow {
  const symbol = order.optionSymbol ?? order.legs[0]?.optionSymbol ?? order.legs[0]?.symbol ?? order.symbol ?? "";
  const label =
    order.class === "multileg"
      ? `${multilegTitle(order)} (${orderLegs(order).map((leg) => `${leg.quantity < 0 ? "short" : "long"} ${contractLabel(leg.symbol)}`).join(", ")})`
      : contractLabel(symbol);
  return {
    order,
    own,
    label,
    netFill: order.class === "multileg" ? multilegNetFill(order) : null,
    editBlocked: editBlockedReason(order),
    pnl,
    closable,
  };
}

export async function accountSnapshot(account: TradierAccountKind, options: { withBalances: boolean }): Promise<Result<AccountResponse>> {
  const [positions, orders, balances] = await Promise.all([
    tradier.getPositions(account),
    tradier.listOrders(account),
    options.withBalances ? tradier.getBalances(account) : Promise.resolve(null),
  ]);

  let log: OrderLog | null = null;
  let logError: string | null = null;
  try {
    if (orders.ok) {
      const earlier = await earlierOwnOrders(account, orders.value);
      log = await reconcileOrderLog(account, [...orders.value, ...earlier], positions.ok ? positions.value : null);
    } else {
      log = (await readOrderLog(account)).log;
    }
  } catch (error) {
    console.error("Reading the Tradier order log failed", error instanceof Error ? error.message : error);
    logError = "This app's order log could not be read, so no row is marked as this page's and Edit / Cancel / Close are off.";
  }

  const ledger = log ? ledgerQuantities(log) : {};
  const tags = log ? ownTags(log) : new Set<string>();
  const isOwn = (order: BrokerOrder) => Boolean(log && order.tag && tags.has(order.tag));
  const ownOrders = orders.ok ? orders.value.filter(isOwn) : [];
  const working = workingCloses(ownOrders);

  // One quote read for the positions' marks and for this page's filled orders' P/L.
  const quoteSymbols = [
    ...new Set([
      ...(positions.ok ? positions.value.map((p) => p.symbol) : []),
      ...ownOrders.filter((o) => (o.execQuantity ?? 0) > 0 || o.status === "filled" || o.legs.some((l) => (l.execQuantity ?? 0) > 0)).flatMap(orderSymbols),
    ]),
  ];
  let quotesError: string | null = null;
  const quotesResult = quoteSymbols.length > 0 ? await tradier.getQuotes(account, quoteSymbols) : null;
  if (quotesResult && !quotesResult.ok) quotesError = `Marks could not be read: ${quotesResult.error}`;
  const quotes = quotesResult?.ok ? quotesResult.value : [];

  let positionRows: AccountResponse["positions"];
  if (positions.ok) {
    const listed = orders.ok ? orders.value : [];
    const ownOpen = openFills([...(log ? fillsOfEarlierOrders(log, listed) : []), ...ownOrders.flatMap(fillsOfOrder)]);
    const otherOpen = openFills(listed.filter((order) => !isOwn(order)).flatMap(fillsOfOrder));
    const rows: PositionRow[] = positions.value.flatMap((position) => {
      const quote = quotes.find((q) => q.symbol === position.symbol);
      const multiplier = multiplierFor(position.symbol);
      const own = ownedPart(position.quantity, ledger[position.symbol]);
      let closableLeft = closableCount(position.symbol, own, working);
      return splitByOrder(position, own, ownOpen, otherOpen).map((part) => {
        const closing = part.own ? Math.min(Math.abs(part.quantity), closableLeft) : 0;
        closableLeft -= closing;
        const costBasis = part.quantity === position.quantity ? position.costBasis : round2((position.costBasis * part.quantity) / position.quantity);
        return {
          ...position,
          quantity: part.quantity,
          costBasis,
          orderId: part.orderId,
          label: contractLabel(position.symbol),
          multiplier,
          last: quote?.last ?? null,
          bid: quote?.bid ?? null,
          ask: quote?.ask ?? null,
          pnl: unrealizedPnl({ quantity: part.quantity, last: quote?.last ?? null, costBasis, multiplier }),
          own: part.own,
          closable: part.quantity < 0 ? 0 - closing : closing,
        };
      });
    });
    positionRows = { ok: true, value: rows };
  } else {
    positionRows = { ok: false, error: `Could not read Tradier: ${positions.error}` };
  }

  let orderRows: AccountResponse["orders"];
  if (orders.ok) {
    const marks = Object.fromEntries(quotes.map((q) => [q.symbol, midPrice(q)]));
    const ownHeld = positions.ok && log ? Object.fromEntries(positions.value.map((p) => [p.symbol, ownedPart(p.quantity, ledger[p.symbol])])) : null;
    const pnl = ownOrderPnl(ownOrders, marks, ownHeld);
    const rows = orders.value
      .map((order) => {
        const own = isOwn(order);
        return orderRow(order, own, own ? (pnl[order.id] ?? null) : null, own ? closableOf(pnl[order.id], positions.ok ? positions.value : null, ledger, working) : []);
      })
      .sort((a, b) => (String(b.order.createDate) > String(a.order.createDate) ? 1 : -1));
    orderRows = { ok: true, value: rows };
  } else {
    orderRows = { ok: false, error: `Could not read Tradier: ${orders.error}` };
  }

  const today = todayEastern();
  const listedTags = new Set(orders.ok ? orders.value.map((o) => o.tag).filter(Boolean) : []);
  const attempts: AttemptRow[] = (log?.entries ?? [])
    .filter((e) => (e.action === "place" || e.action === "close") && easternDay(e.at) === today && !(e.tag && listedTags.has(e.tag)))
    .filter((e) => orders.ok || !e.orderId)
    .map((e) => ({ id: e.id, at: e.at, description: e.description, status: e.status, error: e.error, tag: e.tag, kind: e.kind }))
    .reverse();

  return {
    status: 200,
    body: {
      ok: true,
      at: new Date().toISOString(),
      account: { kind: account, label: tradier.TRADIER_ACCOUNTS[account].label, masked: tradier.maskedTradierAccount(account) },
      balances: balances === null ? null : balances.ok ? { ok: true, value: balances.value } : { ok: false, error: `Could not read Tradier: ${balances.error}` },
      positions: positionRows,
      quotesError,
      orders: orderRows,
      attempts,
      logError,
      retryAfterMs: retryAfter(positions, orders, balances, quotesResult),
    },
  };
}

// ---------------------------------------------------------------- Tradier's position groups

/** At most this many groups are made or removed per click (the rest on the next one). */
const MAX_GROUP_CHANGES = 25;

/**
 * Makes Tradier's own position groups match this page's open orders, on an
 * admin's click (see planOrderGroups for what is never touched). Clicking
 * again is safe: an order that has its group is left as it is. Paper account
 * only, until the user turns it on for the live one.
 */
export async function groupOwnOrders(account: TradierAccountKind, admin: AdminUser): Promise<Result<GroupsResponse>> {
  if (account !== "paper") return fail(403, "Nothing was changed: grouping in Tradier is on for the paper account only.");
  const snapshot = await accountSnapshot(account, { withBalances: false });
  if (!snapshot.body.ok) return fail(snapshot.status, snapshot.body.error);
  const { positions, orders, logError } = snapshot.body;
  if (!positions.ok) return fail(502, `Nothing was changed. ${positions.error}`);
  if (!orders.ok) return fail(502, `Nothing was changed. ${orders.error}`);
  if (logError) return fail(503, `Nothing was changed. ${logError}`);
  const groups = await tradier.getPositionGroups(account);
  if (!groups.ok) return fromTradier(groups, "Nothing was changed: the account's groups could not be read. ");
  let log: OrderLog;
  try {
    log = (await readOrderLog(account)).log;
  } catch (error) {
    console.error("Reading the Tradier order log failed", error instanceof Error ? error.message : error);
    return fail(503, "Nothing was changed: this app's order log could not be read.");
  }
  const ownOrders = new Map(log.entries.flatMap((e) => (e.action === "place" && e.orderId ? [[e.orderId, e.symbols] as const] : [])));
  const plan = planOrderGroups(positions.value, groups.value, ownOrders);

  // Removals first: a contract is free for a new group as soon as its old one is gone.
  const changes = [
    ...plan.remove.map((group) => ({ verb: "Removed", label: group.label, run: () => tradier.deletePositionGroup(account, group.id) })),
    ...plan.create.map((group) => ({ verb: "Created", label: group.label, run: () => tradier.createPositionGroup(account, group.label, group.symbols) })),
  ];
  const done: string[] = [];
  const notes = [...plan.skipped];
  if (changes.length > MAX_GROUP_CHANGES) notes.push(`Only ${MAX_GROUP_CHANGES} changes are made per click: click again for the rest.`);
  for (const change of changes.slice(0, MAX_GROUP_CHANGES)) {
    const result = await change.run();
    if (result.ok) {
      done.push(`${change.verb} “${change.label}”.`);
      continue;
    }
    notes.push(`“${change.label}”: ${result.error}`);
    if (result.kind !== "refused") {
      notes.push("Stopped there. Click again in a moment: groups that are already made are left as they are.");
      break;
    }
  }
  if (done.length > 0) audit(admin, account, "trading.groups", `Tradier position groups: ${done.join(" ")}`);
  const message =
    done.length > 0
      ? done.join(" ")
      : plan.unchanged > 0
        ? `Nothing to change: ${plan.unchanged} open order${plan.unchanged === 1 ? " already has its group" : "s already have their groups"}.`
        : "No group was made: there is no open order from this page to group.";
  return { status: 200, body: { ok: true, message, notes } };
}

// ---------------------------------------------------------------- Placing an order

function newTag(): string {
  return makeTag(todayEastern(), randomBytes(5).toString("hex"));
}

async function safeUpdate(account: TradierAccountKind, id: string, patch: Parameters<typeof updateLogEntry>[2]): Promise<void> {
  try {
    await updateLogEntry(account, id, patch);
  } catch (error) {
    // The intent entry stays as it was; the next refresh matches the order by its tag.
    console.error("Updating the Tradier order log failed", error instanceof Error ? error.message : error);
  }
}

function audit(admin: AdminUser, account: TradierAccountKind, action: string, summary: string): void {
  recordAudit({ actor: adminActor(admin), category: "trading", action, summary: `${accountPrefix(account)}${summary}` });
}

/** Looks a just-sent order up by its tag. ok:true with null means "read the whole list and it is not there". */
async function findOrderByTag(account: TradierAccountKind, tag: string): Promise<tradier.TradierResult<BrokerOrder | null>> {
  const orders = await tradier.listOrders(account);
  if (!orders.ok) return orders;
  return { ok: true, value: orders.value.find((o) => o.tag === tag) ?? null };
}

/**
 * Preview (dry run, nothing placed) or place one ticket. The ticket is
 * checked again here, positions and this app's order log are read fresh
 * (a failed read stops it), and a reduction of a position this page did not
 * open needs `acknowledgeForeign`. For a close, today's orders are read too:
 * the log is brought up to date with their fills first, and what a working
 * order is already closing cannot be closed again.
 */
export async function submitTicket(
  account: TradierAccountKind,
  admin: AdminUser,
  ticket: Ticket,
  options: { preview: boolean; acknowledgeForeign: boolean },
): Promise<Result<SubmitResponse>> {
  const problems = ticketProblems(ticket);
  if (problems.length > 0) return fail(400, problems.join(" "));
  const description = describeTicket(ticket, account);

  const positions = await tradier.getPositions(account);
  if (!positions.ok) {
    return fromTradier(positions, "Nothing was sent: the account's positions could not be read from Tradier (a failed read is never taken as \"no positions\"). ");
  }
  const closing = closingLegs(ticket);
  const orders = closing.length > 0 ? await tradier.listOrders(account) : null;
  if (orders && !orders.ok) {
    return fromTradier(orders, "Nothing was sent: the account's orders could not be read from Tradier, so it is not known whether this is already being closed. ");
  }
  let log: OrderLog;
  try {
    log = orders ? await reconcileOrderLog(account, orders.value, positions.value) : (await readOrderLog(account)).log;
  } catch (error) {
    console.error("Reading the Tradier order log failed", error instanceof Error ? error.message : error);
    return fail(503, "Nothing was sent: this app's order log could not be read, so this order could not be recorded first.");
  }
  const ledger = ledgerQuantities(log);

  const tags = ownTags(log);
  const working = workingCloses((orders?.value ?? []).filter((order) => order.tag && tags.has(order.tag)));
  for (const leg of closing) {
    const held = positions.value.find((p) => p.symbol === leg.symbol)?.quantity ?? 0;
    if (held === 0 || Math.sign(held) !== Math.sign(leg.quantity) || Math.abs(leg.quantity) > Math.abs(held)) {
      return fail(409, "That position has changed since the page last read it. Nothing was sent; check Open positions again.");
    }
    const own = ownedPart(held, ledger[leg.symbol]);
    if (Math.abs(leg.quantity) > Math.abs(own)) {
      return fail(403, `Nothing was sent: only what this page opened can be closed here. ${FOREIGN_WARNING}`);
    }
    if (Math.abs(leg.quantity) > closableCount(leg.symbol, own, working)) {
      return fail(409, `Nothing was sent: an order closing ${contractLabel(leg.symbol)} is already working. See Pending orders.`);
    }
  }

  const conflicts = findHeldConflicts(immediateLegs(ticket), positions.value, ledger);
  const foreignBlocked = conflicts.some((c) => c.foreign);

  if (options.preview) {
    const preview = await tradier.previewOrder(account, buildOrderParams(ticket, newTag()));
    return {
      status: 200,
      body: {
        ok: true,
        mode: "preview",
        description,
        preview: preview.ok ? preview.value : null,
        previewError: preview.ok ? null : preview.error,
        previewRefused: !preview.ok && preview.kind === "refused",
        conflicts,
        foreignBlocked,
      },
    };
  }

  if (foreignBlocked && !options.acknowledgeForeign) {
    return fail(409, `Nothing was sent. ${FOREIGN_WARNING}`, { conflicts, kind: "foreign" });
  }

  const tag = newTag();
  const params = buildOrderParams(ticket, tag);
  let entryId: string;
  try {
    const entry = await addLogEntry(account, {
      by: admin.username,
      action: closing.length > 0 ? "close" : "place",
      kind: ticket.kind,
      tag,
      description,
      params,
      symbols: ticketSymbols(ticket),
      orderId: null,
      status: "sending",
      error: null,
    });
    entryId = entry.id;
  } catch (error) {
    console.error("Writing the Tradier order intent failed", error instanceof Error ? error.message : error);
    return fail(503, "Nothing was sent: this app's order log could not be saved, so the order could not be recorded first.");
  }

  const placed = await tradier.placeOrder(account, params);
  if (placed.ok) {
    await safeUpdate(account, entryId, { orderId: placed.value.id, status: "submitted" });
    audit(admin, account, "trading.order.place", `${description.replace(/\?$/, "")}: sent, Tradier order ${placed.value.id} (${tag}).`);
    return { status: 200, body: { ok: true, mode: "placed", description, orderId: placed.value.id, tag, message: `Sent. Tradier order ${placed.value.id}.` } };
  }

  if (placed.notSent) {
    await safeUpdate(account, entryId, { status: "not-placed", error: placed.error });
    return fail(placed.kind === "rate-limit" ? 429 : 503, `Nothing was sent. ${placed.error}`, { kind: placed.kind, retryAfterMs: placed.retryAfterMs });
  }
  if (placed.kind === "refused") {
    await safeUpdate(account, entryId, { status: "refused", error: placed.error });
    audit(admin, account, "trading.order.refused", `${description.replace(/\?$/, "")}: refused by Tradier (${placed.error}).`);
    return fail(422, `Tradier refused the order: ${placed.error}`, { kind: "refused" });
  }

  // The outcome is not known (rate limit, timeout, lost reply): look the order up by its tag before saying anything.
  const lookup = await findOrderByTag(account, tag);
  if (lookup.ok && lookup.value) {
    await safeUpdate(account, entryId, { orderId: lookup.value.id, status: lookup.value.status });
    audit(admin, account, "trading.order.place", `${description.replace(/\?$/, "")}: reply lost, found by tag as Tradier order ${lookup.value.id}.`);
    return {
      status: 200,
      body: { ok: true, mode: "placed", description, orderId: lookup.value.id, tag, message: `The reply was lost, but the order was found on Tradier by its tag: order ${lookup.value.id}.` },
    };
  }
  if (lookup.ok && placed.kind === "rate-limit") {
    await safeUpdate(account, entryId, { status: "not-placed", error: placed.error });
    return fail(429, "Tradier rate-limited the order. It was looked up by its tag and was NOT placed. Wait a few seconds, then send it again.", {
      kind: "rate-limit",
      retryAfterMs: placed.retryAfterMs,
    });
  }
  await safeUpdate(account, entryId, { status: "unknown", error: placed.error });
  audit(admin, account, "trading.order.unknown", `${description.replace(/\?$/, "")}: outcome unknown (${placed.error}).`);
  return fail(
    504,
    `${placed.error} ${lookup.ok ? "The order is not on Tradier's list yet" : "Tradier's order list could not be checked"}, so whether it was placed is not known. It shows in Today's orders as "unknown" and is matched by its tag (${tag}) on the next refresh. Do not send it again until it is resolved.`,
    { kind: "unknown" },
  );
}

// ---------------------------------------------------------------- Editing and cancelling this page's own orders

async function ownOrder(account: TradierAccountKind, id: string): Promise<Result<never> | { order: BrokerOrder }> {
  if (!/^\d{1,20}$/.test(id)) return fail(400, "Unknown order.");
  const order = await tradier.getOrder(account, id);
  if (!order.ok) return fromTradier(order, "Nothing was sent: the order could not be read from Tradier. ");
  let log: OrderLog;
  try {
    log = (await readOrderLog(account)).log;
  } catch (error) {
    console.error("Reading the Tradier order log failed", error instanceof Error ? error.message : error);
    return fail(503, "Nothing was sent: this app's order log could not be read, so it is not known whether this order is this page's.");
  }
  if (!order.value.tag || !ownTags(log).has(order.value.tag)) {
    return fail(403, `Nothing was sent: only this page's own orders can be changed here. ${FOREIGN_WARNING}`);
  }
  return { order: order.value };
}

function orderLabel(order: BrokerOrder): string {
  return contractLabel(order.optionSymbol ?? order.symbol ?? "");
}

export async function editOrder(account: TradierAccountKind, admin: AdminUser, id: string, edit: OrderEdit): Promise<Result<ActionResponse>> {
  const found = await ownOrder(account, id);
  if ("status" in found) return found;
  const { order } = found;
  const problems = editProblems(order, edit);
  if (problems.length > 0) return fail(400, problems.join(" "));

  const params = buildModifyParams(order, edit);
  const what = order.type === "stop" ? "stop" : "price";
  const before = order.type === "stop" ? order.stop : order.price;
  const description = `Change order ${id} (${orderLabel(order)}): ${what} ${before ?? "—"} → ${params.price ?? params.stop}, ${edit.duration}`;
  let entryId: string;
  try {
    entryId = (
      await addLogEntry(account, {
        by: admin.username,
        action: "modify",
        kind: order.class,
        tag: null,
        description,
        params,
        symbols: [order.optionSymbol ?? order.symbol ?? ""].filter(Boolean),
        orderId: id,
        status: "sending",
        error: null,
      })
    ).id;
  } catch (error) {
    console.error("Writing the Tradier edit intent failed", error instanceof Error ? error.message : error);
    return fail(503, "Nothing was sent: this app's order log could not be saved.");
  }

  const result = await tradier.modifyOrder(account, id, params);
  if (!result.ok && result.kind === "refused") {
    await safeUpdate(account, entryId, { status: "refused", error: result.error });
    return fail(422, `Tradier refused the change: ${result.error}`, { kind: "refused" });
  }
  const after = await tradier.getOrder(account, id);
  const now = after.ok ? `Tradier shows it as ${after.value.status}, ${what} ${(order.type === "stop" ? after.value.stop : after.value.price) ?? "—"}, ${after.value.duration ?? "—"}.` : "It could not be read back; check Pending orders.";
  if (!result.ok) {
    await safeUpdate(account, entryId, { status: "unknown", error: result.error });
    return fail(504, `${result.error} Whether the change went through is not known. ${now}`, { kind: "unknown" });
  }
  await safeUpdate(account, entryId, { status: "submitted" });
  audit(admin, account, "trading.order.modify", `${description}.`);
  return { status: 200, body: { ok: true, message: `Change sent. ${now}`, status: after.ok ? after.value.status : null } };
}

export async function cancelOwnOrder(account: TradierAccountKind, admin: AdminUser, id: string): Promise<Result<ActionResponse>> {
  const found = await ownOrder(account, id);
  if ("status" in found) return found;
  const { order } = found;
  if (!isPendingStatus(order.status)) return fail(409, `Nothing was sent: the order is already ${order.status}.`);

  const description = `Cancel order ${id} (${orderLabel(order)}${order.legs.length > 0 ? `, all ${order.legs.length} legs` : ""})`;
  let entryId: string;
  try {
    entryId = (
      await addLogEntry(account, {
        by: admin.username,
        action: "cancel",
        kind: order.class,
        tag: null,
        description,
        params: {},
        symbols: [order.optionSymbol ?? order.symbol ?? ""].filter(Boolean),
        orderId: id,
        status: "sending",
        error: null,
      })
    ).id;
  } catch (error) {
    console.error("Writing the Tradier cancel intent failed", error instanceof Error ? error.message : error);
    return fail(503, "Nothing was sent: this app's order log could not be saved.");
  }

  const result = await tradier.cancelOrder(account, id);
  // A cancel can lose a race with a fill: read the order and the positions again before saying it is gone.
  const [after, positions] = await Promise.all([tradier.getOrder(account, id), tradier.getPositions(account)]);
  if (after.ok) {
    try {
      await reconcileOrderLog(account, [after.value], positions.ok ? positions.value : null);
    } catch (error) {
      console.error("Updating the Tradier order log after a cancel failed", error instanceof Error ? error.message : error);
    }
  }
  const status = after.ok ? after.value.status : null;
  const message =
    status === "canceled"
      ? "Canceled."
      : status === "filled"
        ? "It filled before the cancel arrived: the position is open (see Open positions)."
        : status === "partially_filled"
          ? "Partly filled: Tradier still shows the rest as working. Check Pending orders and Open positions."
          : status
            ? `Cancel sent; Tradier still shows it as ${status}. It should update shortly.`
            : "Cancel sent, but the order could not be read back: check Pending orders.";

  if (!result.ok && result.kind === "refused") {
    await safeUpdate(account, entryId, { status: "refused", error: result.error });
    return fail(422, `Tradier refused the cancel: ${result.error} ${status ? `It is ${status}.` : ""}`.trim(), { kind: "refused" });
  }
  await safeUpdate(account, entryId, { status: result.ok ? (status ?? "submitted") : "unknown", error: result.ok ? null : result.error });
  audit(admin, account, "trading.order.cancel", `${description}: ${message}`);
  if (!result.ok) return fail(504, `${result.error} ${message}`, { kind: "unknown" });
  return { status: 200, body: { ok: true, message, status } };
}
