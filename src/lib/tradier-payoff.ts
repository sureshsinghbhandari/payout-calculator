import { isOpeningSide, isOptionSymbol, multiplierFor, orderLegs, parseOcc, round2, sideSign, spreadQuantity, underlyingForRoot, type BrokerOrder } from "./tradier-orders";

/**
 * Payoff at expiration: what a set of legs is worth, in dollars, for each
 * price of the underlying on the expiration day. Each option is worth its
 * intrinsic value then, so the curve is straight between strikes.
 */

export interface PayoffLeg {
  /** OCC option symbol, or a stock symbol. */
  symbol: string;
  /** Signed: + long, − short; contracts or shares. */
  quantity: number;
}

export interface PayoffSpec {
  /** Shown as the popup's title, e.g. "Order 123456: SPX Put Credit Spread". */
  title: string;
  /** The symbol whose price is on the x axis (SPX for SPXW options). */
  underlying: string;
  legs: PayoffLeg[];
  /** Dollars received when it was opened: + for a credit, − for a debit. */
  cash: number;
  /** What it is worth now, when known (open positions), shown as a dot at the current price. */
  nowPnl: number | null;
  /** Where the entry price came from, in words ("the fill prices", "the limit price, 1.25 credit"…). */
  basis: string;
}

export interface PayoffSummary {
  /** Prices where the line bends (the strikes), sorted. */
  kinks: number[];
  /** null = no limit (it keeps rising as the price goes up). */
  maxProfit: number | null;
  /** As a negative number; null = no limit. */
  maxLoss: number | null;
  breakEvens: number[];
}

/** An option's value at expiration for an underlying price, or the price itself for stock. */
function valueAt(symbol: string, price: number): number {
  const occ = parseOcc(symbol);
  if (!occ) return price;
  return occ.right === "call" ? Math.max(0, price - occ.strike) : Math.max(0, occ.strike - price);
}

/** Profit or loss in dollars if the underlying is at `price` on the expiration day. */
export function payoffAt(spec: Pick<PayoffSpec, "legs" | "cash">, price: number): number {
  return spec.legs.reduce((sum, leg) => sum + leg.quantity * multiplierFor(leg.symbol) * valueAt(leg.symbol, price), spec.cash);
}

/** How fast the payoff changes above the highest strike (dollars per point). */
function slopeAbove(spec: Pick<PayoffSpec, "legs">): number {
  return spec.legs.reduce((sum, leg) => {
    const occ = parseOcc(leg.symbol);
    return sum + leg.quantity * multiplierFor(leg.symbol) * (occ ? (occ.right === "call" ? 1 : 0) : 1);
  }, 0);
}

export function payoffSummary(spec: Pick<PayoffSpec, "legs" | "cash">): PayoffSummary {
  const kinks = [...new Set(spec.legs.flatMap((leg) => parseOcc(leg.symbol)?.strike ?? []))].sort((a, b) => a - b);
  const points = [0, ...kinks.filter((k) => k > 0)];
  const values = points.map((price) => payoffAt(spec, price));
  const slope = slopeAbove(spec);
  const tiny = 1e-9;

  const breakEvens: number[] = [];
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [values[i - 1], values[i]];
    if ((a < 0 && b > 0) || (a > 0 && b < 0)) breakEvens.push(points[i - 1] + ((points[i] - points[i - 1]) * -a) / (b - a));
    else if (Math.abs(b) < tiny && Math.abs(a) > tiny) breakEvens.push(points[i]);
  }
  const last = values[values.length - 1];
  if (Math.abs(slope) > tiny && Math.sign(last) !== Math.sign(slope) && Math.abs(last) > tiny) {
    breakEvens.push(points[points.length - 1] - last / slope);
  }

  const high = Math.max(...values);
  const low = Math.min(...values);
  return {
    kinks,
    maxProfit: slope > tiny ? null : round2(high),
    maxLoss: slope < -tiny ? null : round2(Math.min(0, low)),
    breakEvens: breakEvens.map((price) => round2(price)),
  };
}

/** The price range to draw: every strike, break-even and the current price, with room on both sides. */
export function payoffRange(summary: PayoffSummary, spot: number | null): [number, number] {
  const marks = [...summary.kinks, ...summary.breakEvens, ...(spot !== null && spot > 0 ? [spot] : [])];
  if (marks.length === 0) return [0, 1];
  const min = Math.min(...marks);
  const max = Math.max(...marks);
  const centre = (min + max) / 2;
  const pad = Math.max((max - min) * 0.5, centre * 0.02, 1);
  return [Math.max(0, min - pad), max + pad];
}

/** Every leg on one expiration day: otherwise the value of the later legs on the first day is not just intrinsic. */
function oneExpiration(legs: PayoffLeg[]): boolean {
  const days = new Set(legs.flatMap((leg) => parseOcc(leg.symbol)?.expiration ?? []));
  return days.size === 1;
}

function underlyingOf(legs: PayoffLeg[]): string | null {
  const names = new Set(
    legs.map((leg) => {
      const occ = parseOcc(leg.symbol);
      return occ ? underlyingForRoot(occ.root) : leg.symbol;
    }),
  );
  return names.size === 1 ? [...names][0] : null;
}

/** A payoff for the legs, or null when it cannot be drawn (no option, mixed underlyings or expirations). */
export function payoffSpec(input: Omit<PayoffSpec, "underlying">): PayoffSpec | null {
  const legs = input.legs.filter((leg) => leg.quantity !== 0);
  if (legs.length === 0 || !legs.some((leg) => isOptionSymbol(leg.symbol)) || !oneExpiration(legs) || !Number.isFinite(input.cash)) return null;
  const underlying = underlyingOf(legs);
  return underlying ? { ...input, legs: legs.map(({ symbol, quantity }) => ({ symbol, quantity })), cash: round2(input.cash), underlying } : null;
}

/**
 * The payoff of an order that opens a position: at its fill prices, or at its
 * limit price while it is working. Null for an order that closes something,
 * a market order with no fill yet, or anything else it cannot be drawn for.
 * A bracket (OTO / OTOCO) is drawn for its entry leg.
 */
export function orderPayoff(order: BrokerOrder, title: string): PayoffSpec | null {
  if (order.class === "multileg") {
    const legs = orderLegs(order);
    if (legs.some((leg) => !leg.side || !isOpeningSide(leg.side))) return null;
    if (legs.every((leg) => leg.filled !== null)) {
      const cash = -legs.reduce((sum, leg) => sum + leg.quantity * multiplierFor(leg.symbol) * (leg.filled ?? 0), 0);
      return payoffSpec({ title, legs, cash, nowPnl: null, basis: "the fill prices" });
    }
    const spreads = spreadQuantity(order);
    if (order.price === null || spreads === null || (order.type !== "credit" && order.type !== "debit")) return null;
    const cash = (order.type === "credit" ? 1 : -1) * order.price * multiplierFor(legs[0].symbol) * spreads;
    return payoffSpec({ title, legs, cash, nowPnl: null, basis: `the limit price, ${order.price.toFixed(2)} ${order.type}` });
  }

  const entry = order.legs.length > 0 ? order.legs[0] : order;
  const symbol = entry.optionSymbol ?? entry.symbol;
  const quantity = entry.quantity ?? order.quantity;
  if (!symbol || !entry.side || !isOpeningSide(entry.side) || !quantity) return null;
  const filled = entry.avgFillPrice !== null && (entry.avgFillPrice > 0 || (entry.execQuantity ?? 0) > 0) ? entry.avgFillPrice : null;
  const price = filled ?? (entry.type === "limit" ? entry.price : null);
  if (price === null) return null;
  const signed = sideSign(entry.side) * quantity;
  return payoffSpec({
    title,
    legs: [{ symbol, quantity: signed }],
    cash: -signed * multiplierFor(symbol) * price,
    nowPnl: null,
    basis: filled !== null ? "the fill price" : `the limit price, ${price.toFixed(2)}`,
  });
}
