import { parseOcc } from "./tradier-orders";
import type { PositionRow } from "./tradier-orders-api";

/**
 * Tradier's own position groups (the named groups on its Positions screen),
 * matched to the orders this page placed: one group per order, named after
 * the order number. A group is only a label: it never changes a position.
 *
 * Tradier allows a contract in one group only, and the automated strategies
 * make groups on the same account. So a contract that another group already
 * has, or that a strategy also holds, is left out, and only groups this page
 * made are ever removed.
 */

export interface TradierGroup {
  id: string;
  label: string;
  symbols: string[];
}

export interface GroupPlan {
  create: { orderId: string; label: string; symbols: string[] }[];
  /** This page's groups whose order has nothing open any more. */
  remove: TradierGroup[];
  /** Open orders that already have their group. */
  unchanged: number;
  /** What was left out and why, in words. */
  skipped: string[];
}

const MAX_LABEL = 64;
const LABEL_RE = /^Order (\d+)(?: |$)/;

/** "Order 123456 SPXW 12/14 6100C/6150C", at most 64 characters (Tradier's limit). */
export function orderGroupLabel(orderId: string, symbols: string[]): string {
  const legs = symbols.map(parseOcc);
  const first = legs[0];
  const sameDay = first && legs.every((leg) => leg?.root === first.root && leg.expiration === first.expiration);
  const what = sameDay
    ? `${first.root} ${first.expiration.slice(5).replace("-", "/")} ${legs.map((leg) => `${leg!.strike}${leg!.right === "call" ? "C" : "P"}`).join("/")}`
    : symbols.length === 1
      ? symbols[0]
      : `${symbols.length} contracts`;
  return `Order ${orderId} ${what}`.slice(0, MAX_LABEL).trim();
}

/**
 * What to change so every open order of this page has its group. `ownOrders`
 * is this page's orders (from its log) with the contracts each one traded: a
 * group counts as this page's only when its name starts with one of those
 * order numbers and it holds nothing but that order's contracts.
 */
export function planOrderGroups(rows: PositionRow[], groups: TradierGroup[], ownOrders: Map<string, string[]>): GroupPlan {
  const plan: GroupPlan = { create: [], remove: [], unchanged: 0, skipped: [] };
  const ownOrderOf = (group: TradierGroup): string | null => {
    const orderId = LABEL_RE.exec(group.label)?.[1];
    const contracts = orderId ? ownOrders.get(orderId) : undefined;
    return orderId && contracts && group.symbols.every((symbol) => contracts.includes(symbol)) ? orderId : null;
  };

  const open = new Map<string, PositionRow[]>();
  for (const row of rows) if (row.own && row.orderId) open.set(row.orderId, [...(open.get(row.orderId) ?? []), row]);
  const unknownOrder = new Set(rows.filter((row) => row.own && !row.orderId).map((row) => row.symbol));
  const foreign = new Set(rows.filter((row) => !row.own).map((row) => row.symbol));

  const grouped = new Set<string>();
  /** Contract (Tradier ignores letter case) -> the name of the group that has it. */
  const taken = new Map<string, string>();
  for (const group of groups) {
    const orderId = ownOrderOf(group);
    if (orderId && !open.has(orderId) && !group.symbols.some((symbol) => unknownOrder.has(symbol))) {
      plan.remove.push(group);
      continue;
    }
    if (orderId) grouped.add(orderId);
    for (const symbol of group.symbols) taken.set(symbol.toUpperCase(), group.label);
  }

  // The older order keeps a contract two orders share.
  for (const [orderId, legs] of [...open].sort(([a], [b]) => Number(a) - Number(b))) {
    if (grouped.has(orderId)) {
      plan.unchanged++;
      continue;
    }
    const symbols: string[] = [];
    for (const { symbol, label } of legs) {
      const holder = taken.get(symbol.toUpperCase());
      if (holder) plan.skipped.push(`Order ${orderId}: ${label} is already in the group “${holder}”.`);
      else if (foreign.has(symbol)) plan.skipped.push(`Order ${orderId}: ${label} is also held by another strategy.`);
      else symbols.push(symbol);
    }
    if (symbols.length === 0) continue;
    const label = orderGroupLabel(orderId, symbols);
    plan.create.push({ orderId, label, symbols });
    for (const symbol of symbols) taken.set(symbol.toUpperCase(), label);
  }
  return plan;
}
