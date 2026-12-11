/**
 * The JSON the Trading orders page's routes (src/app/admin/trading/orders/api/*)
 * send back to the page. Shapes only; no secrets ever appear in them (the
 * account id only masked, never the token).
 */
import type { BrokerOrder, ChainOption, HeldConflict, OrderPnl, Ownership, Position, Quote, TradierAccountKind } from "./tradier-orders";

/** One account the page can use, as the page gets it (id masked). */
export interface AccountChoice {
  kind: TradierAccountKind;
  label: string;
  masked: string;
}

export interface ApiFailure {
  ok: false;
  error: string;
  /** "rate-limit", "refused", "unknown" (an order's outcome is not known yet), "not-configured", … */
  kind?: string;
  retryAfterMs?: number;
  conflicts?: HeldConflict[];
}

export type Part<T> = { ok: true; value: T } | { ok: false; error: string };

export interface MarketResponse {
  ok: true;
  symbol: string;
  expirations: string[];
  quote: Quote | null;
}

export interface ChainResponse {
  ok: true;
  symbol: string;
  expiration: string;
  options: ChainOption[];
  quote: Quote | null;
  at: string;
}

export interface QuotesResponse {
  ok: true;
  quotes: Quote[];
  at: string;
}

export interface Balances {
  accountType: string | null;
  optionBuyingPower: number | null;
  totalEquity: number | null;
}

export interface PositionRow extends Position {
  label: string;
  multiplier: number;
  last: number | null;
  bid: number | null;
  ask: number | null;
  pnl: number | null;
  ownership: Ownership;
  /** The signed part this page opened. */
  own: number;
}

export interface OrderRow {
  order: BrokerOrder;
  /** Placed by this page (its ext- tag is in this app's order log). */
  own: boolean;
  label: string;
  /** A multi-leg order's net fill per spread (credit or debit by its type). */
  netFill: number | null;
  /** Why it cannot be edited; null when it can. */
  editBlocked: string | null;
  /** This page's own orders only: realised and open P/L from its fills (null for other orders, or when it could not be worked out). */
  pnl: OrderPnl | null;
  /** This page's own filled single-leg order still open: what the Close button closes (signed like the position). */
  closable: { symbol: string; quantity: number } | null;
}

/** One of this page's attempts today that is not on Tradier's order list (refused, not placed, or outcome unknown). */
export interface AttemptRow {
  id: string;
  at: string;
  description: string;
  status: string;
  error: string | null;
  tag: string | null;
  kind: string;
}

export interface AccountResponse {
  ok: true;
  at: string;
  account: AccountChoice;
  balances: Part<Balances> | null;
  positions: Part<PositionRow[]>;
  /** Set when the positions were read but their quotes were not. */
  quotesError: string | null;
  orders: Part<OrderRow[]>;
  attempts: AttemptRow[];
  /** Null when this app's order log was read; otherwise why ownership cannot be shown (every row then counts as "other"). */
  logError: string | null;
  /** Set when a part was rate-limited: wait at least this long before asking again. */
  retryAfterMs: number | null;
}

export interface PreviewCost {
  cost: number | null;
  orderCost: number | null;
  commission: number | null;
  fees: number | null;
  marginChange: number | null;
  optionRequirement: number | null;
  dayTrades: number | null;
  strategy: string | null;
}

export interface PreviewResponse {
  ok: true;
  mode: "preview";
  description: string;
  preview: PreviewCost | null;
  previewError: string | null;
  /** Tradier refused the dry run: the real order would be refused too, so the page does not offer to send it. */
  previewRefused: boolean;
  conflicts: HeldConflict[];
  /** It would reduce or flip a position this page did not open: refused unless the person ticks the warning. */
  foreignBlocked: boolean;
}

export interface PlacedResponse {
  ok: true;
  mode: "placed";
  description: string;
  orderId: string;
  tag: string;
  message: string;
}

export type SubmitResponse = PreviewResponse | PlacedResponse;

export interface ActionResponse {
  ok: true;
  message: string;
  status: string | null;
}

/** The warning shown before touching a position or order this page did not open. */
export const FOREIGN_WARNING =
  "This order/position was not placed by this tab and may belong to an automated strategy. Changing it can break that strategy.";
