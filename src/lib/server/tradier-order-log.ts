import "server-only";
import { randomBytes } from "node:crypto";
import { StoreConflictError, StoreError, get, isObjectStoreConfigured, put } from "./object-store";
import { APP_ENV, IS_PRODUCTION_DATA } from "./app-env";
import { isFinalStatus, multilegNetFill, ownedPart, sideSign, spreadQuantity, type BrokerOrder, type Position, type TradierAccountKind } from "../tradier-orders";

/**
 * This app's own record of every order attempt on the Tradier account (one
 * private JSON document in Supabase, like the app's other documents). It is
 * what tells this page's orders and positions from the automated strategies'
 * ones, and what finds an order whose reply was lost. Nothing in it is sent
 * anywhere else. No token is ever stored; params are the form fields sent.
 *
 *  - An intent entry is written BEFORE an order is sent (status "sending"),
 *    so a lost reply can be looked up by its tag instead of sending again.
 *  - `ledger` holds, per contract, the signed quantity this page's own fills
 *    added (buys +, sells −). Each fill is added exactly once (`applied`).
 *    It is trimmed to what the account really holds, so a position closed or
 *    expired elsewhere stops counting as this page's.
 *  - The LIVE and the paper account each have their own log, so a paper
 *    order never counts as this page's on the live account (or the reverse).
 */

/** Where an account's log is kept (per data set, like the app's other documents). */
export function orderLogPath(account: TradierAccountKind): string {
  const folder = account === "live" ? "" : "paper/";
  return IS_PRODUCTION_DATA ? `trading-orders/${folder}log.json` : `trading-orders/${APP_ENV}/${folder}log.json`;
}

const MAX_ENTRIES = 600;
const WRITE_ATTEMPTS = 5;
/** A ledger line touched this recently is not trimmed (a fill can show up before the positions do). */
const LEDGER_SETTLE_MS = 2 * 60_000;

export type LogAction = "place" | "close" | "modify" | "cancel";

export interface OrderLogEntry {
  id: string;
  /** ISO time the attempt was made. */
  at: string;
  /** Username of the admin who clicked. */
  by: string;
  action: LogAction;
  /** Ticket kind (option, spread, stock, close, close-legs) or the edited order's class. */
  kind: string;
  /** The ext- tag sent with a placed order; null for edits and cancels. */
  tag: string | null;
  description: string;
  /** The form fields sent to Tradier (never the token). */
  params: Record<string, string>;
  symbols: string[];
  /** Tradier's order id (for an edit or cancel: the order it acted on). */
  orderId: string | null;
  /**
   * "sending" (written before the request), "submitted", "refused" (Tradier
   * said no; nothing placed), "not-placed" (confirmed by looking up the tag),
   * "unknown" (reply lost and not found yet), then Tradier's own statuses.
   */
  status: string;
  error: string | null;
  fillPrice: number | null;
  filledQuantity: number | null;
  /** Signed fill quantities per contract already added to the ledger. */
  applied: Record<string, number>;
  updatedAt: string;
}

export interface LedgerLine {
  quantity: number;
  updatedAt: string;
}

export interface OrderLog {
  entries: OrderLogEntry[];
  ledger: Record<string, LedgerLine>;
}

export function isOrderLogConfigured(): boolean {
  return isObjectStoreConfigured();
}

function emptyLog(): OrderLog {
  return { entries: [], ledger: {} };
}

function parseLog(text: string): OrderLog {
  const raw = JSON.parse(text) as Partial<OrderLog>;
  const entries = Array.isArray(raw.entries)
    ? raw.entries.filter((e): e is OrderLogEntry => typeof e === "object" && e !== null && typeof e.id === "string" && typeof e.at === "string")
    : [];
  const ledger: Record<string, LedgerLine> = {};
  if (raw.ledger && typeof raw.ledger === "object") {
    for (const [symbol, line] of Object.entries(raw.ledger)) {
      if (line && typeof line.quantity === "number" && Number.isFinite(line.quantity) && line.quantity !== 0) {
        ledger[symbol] = { quantity: line.quantity, updatedAt: typeof line.updatedAt === "string" ? line.updatedAt : new Date(0).toISOString() };
      }
    }
  }
  return { entries: entries.map((e) => ({ ...e, applied: e.applied ?? {} })), ledger };
}

/** The log and its version. Throws when storage is not set up or cannot be read (an unknown log is never treated as empty). */
export async function readOrderLog(account: TradierAccountKind): Promise<{ log: OrderLog; version: string | null }> {
  if (!isOrderLogConfigured()) throw new StoreError("The order log needs storage (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY).");
  const result = await get(orderLogPath(account), { access: "private", useCache: false });
  if (!result) return { log: emptyLog(), version: null };
  const text = await new Response(result.stream).text();
  return { log: parseLog(text), version: result.blob.etag };
}

/** The ledger as plain signed quantities. */
export function ledgerQuantities(log: OrderLog): Record<string, number> {
  return Object.fromEntries(Object.entries(log.ledger).map(([symbol, line]) => [symbol, line.quantity]));
}

/** Tags of the orders this page placed. */
export function ownTags(log: OrderLog): Set<string> {
  return new Set(log.entries.filter((e) => e.tag && (e.action === "place" || e.action === "close")).map((e) => e.tag as string));
}

function prune(log: OrderLog): void {
  if (log.entries.length <= MAX_ENTRIES) return;
  // Oldest first; drop finished entries until under the cap (unfinished ones are always kept).
  log.entries.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  let excess = log.entries.length - MAX_ENTRIES;
  log.entries = log.entries.filter((entry) => {
    if (excess > 0 && (isFinalStatus(entry.status) || ["refused", "not-placed"].includes(entry.status) || entry.action === "modify" || entry.action === "cancel")) {
      excess--;
      return false;
    }
    return true;
  });
}

/**
 * Read, change, write only if unchanged since the read (retried on a
 * conflict). `change` returns false when it changed nothing, so nothing is written.
 */
async function mutate(account: TradierAccountKind, change: (log: OrderLog) => boolean): Promise<OrderLog> {
  for (let attempt = 1; attempt <= WRITE_ATTEMPTS; attempt++) {
    const { log, version } = await readOrderLog(account);
    if (!change(log)) return log;
    prune(log);
    try {
      await put(orderLogPath(account), JSON.stringify(log), {
        access: "private",
        addRandomSuffix: false,
        contentType: "application/json",
        ...(version ? { allowOverwrite: true, ifMatch: version } : { allowOverwrite: false }),
      });
      return log;
    } catch (error) {
      if (!(error instanceof StoreConflictError) || attempt === WRITE_ATTEMPTS) throw error;
      await new Promise((resolve) => setTimeout(resolve, 50 + Math.random() * 150 * attempt));
    }
  }
  throw new StoreError("The order log could not be saved.");
}

export type NewLogEntry = Pick<OrderLogEntry, "by" | "action" | "kind" | "tag" | "description" | "params" | "symbols" | "orderId" | "status" | "error">;

/** Writes an entry (the intent record, before anything is sent). Throws if it cannot be saved: then nothing may be sent. */
export async function addLogEntry(account: TradierAccountKind, input: NewLogEntry): Promise<OrderLogEntry> {
  const now = new Date().toISOString();
  const entry: OrderLogEntry = {
    ...input,
    id: randomBytes(6).toString("hex"),
    at: now,
    fillPrice: null,
    filledQuantity: null,
    applied: {},
    updatedAt: now,
  };
  await mutate(account, (log) => {
    log.entries.push(entry);
    return true;
  });
  return entry;
}

export async function updateLogEntry(account: TradierAccountKind, id: string, patch: Partial<Pick<OrderLogEntry, "orderId" | "status" | "error">>): Promise<void> {
  await mutate(account, (log) => {
    const entry = log.entries.find((e) => e.id === id);
    if (!entry) return false;
    Object.assign(entry, patch, { updatedAt: new Date().toISOString() });
    return true;
  });
}

/** Signed filled quantity per contract of an order (a multi-leg or bracket order per leg). */
export function orderFills(order: BrokerOrder): Record<string, number> {
  const fills: Record<string, number> = {};
  const add = (symbol: string | null, side: string | null, quantity: number) => {
    if (!symbol || !side || !(quantity > 0)) return;
    fills[symbol] = (fills[symbol] ?? 0) + sideSign(side) * quantity;
  };
  if (order.legs.length > 0) {
    for (const leg of order.legs) {
      const executed = leg.execQuantity ?? (leg.status === "filled" || (order.class === "multileg" && order.status === "filled") ? (leg.quantity ?? 0) : 0);
      add(leg.optionSymbol ?? leg.symbol, leg.side, executed);
    }
  } else {
    const executed = order.execQuantity ?? (order.status === "filled" ? (order.quantity ?? 0) : 0);
    add(order.optionSymbol ?? order.symbol, order.side, executed);
  }
  return fills;
}

function fillPriceOf(order: BrokerOrder): number | null {
  if (order.class === "multileg") return multilegNetFill(order);
  if (order.legs.length > 0) return order.legs[0].avgFillPrice || null;
  return order.avgFillPrice || null;
}

/** Contracts, shares or spreads filled (Tradier's own number for a spread adds up its legs). */
function filledQuantityOf(order: BrokerOrder): number | null {
  const spreads = order.class === "multileg" ? spreadQuantity(order) : null;
  if (spreads === null || order.execQuantity === null || !order.quantity) return order.execQuantity;
  return Math.floor((order.execQuantity / order.quantity) * spreads);
}

/**
 * Brings the log up to date with what Tradier reports: matches this page's
 * entries to orders by tag (finding the id of a lost reply), records status,
 * fills and errors, adds each new fill to the ledger once, and trims the
 * ledger to the positions actually held (only when `positions` is a real
 * read). Writes only when something changed.
 */
export async function reconcileOrderLog(account: TradierAccountKind, orders: BrokerOrder[], positions: Position[] | null): Promise<OrderLog> {
  return mutate(account, (log) => {
    const before = JSON.stringify(log);
    const now = new Date().toISOString();
    const byTag = new Map(orders.filter((o) => o.tag).map((o) => [o.tag as string, o]));
    const byId = new Map(orders.map((o) => [o.id, o]));

    for (const entry of log.entries) {
      if (entry.action !== "place" && entry.action !== "close") continue;
      const order = (entry.tag ? byTag.get(entry.tag) : undefined) ?? (entry.orderId ? byId.get(entry.orderId) : undefined);
      if (!order) continue;
      const entryBefore = JSON.stringify(entry);
      entry.orderId = order.id;
      entry.status = order.status;
      if (order.reason) entry.error = order.reason;
      const fills = orderFills(order);
      for (const [symbol, filled] of Object.entries(fills)) {
        const delta = filled - (entry.applied[symbol] ?? 0);
        if (delta === 0) continue;
        const quantity = (log.ledger[symbol]?.quantity ?? 0) + delta;
        if (quantity === 0) delete log.ledger[symbol];
        else log.ledger[symbol] = { quantity, updatedAt: now };
        entry.applied[symbol] = filled;
      }
      entry.fillPrice = fillPriceOf(order) ?? entry.fillPrice;
      entry.filledQuantity = filledQuantityOf(order) ?? entry.filledQuantity;
      if (JSON.stringify(entry) !== entryBefore) entry.updatedAt = now;
    }

    if (positions) {
      const settled = Date.now() - LEDGER_SETTLE_MS;
      for (const [symbol, line] of Object.entries(log.ledger)) {
        if (Date.parse(line.updatedAt) > settled) continue;
        const held = positions.find((p) => p.symbol === symbol)?.quantity ?? 0;
        const own = ownedPart(held, line.quantity);
        if (own === 0) delete log.ledger[symbol];
        else if (own !== line.quantity) log.ledger[symbol] = { quantity: own, updatedAt: line.updatedAt };
      }
    }
    return JSON.stringify(log) !== before;
  });
}
