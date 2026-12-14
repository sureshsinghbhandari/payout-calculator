/**
 * Orders on the one Tradier account the Trading orders page trades
 * ("Suresh Tradier Live", a LIVE real-money account, or "Suresh Tradier Paper"). Pure helpers shared by
 * the server routes and the page: no secrets and no server-only imports here.
 *
 * The payloads below are the ones the separate trading app (tradiersuinew)
 * sends to Tradier for the same tickets, plus a `tag` starting with "ext-" so
 * this app's orders can be told apart from that app's automated ones (whose
 * tags start with "gw"). The account is shared with those automated
 * strategies, so nothing here ever acts on its own: every order is one
 * person's click after a confirmation.
 */

// ---------------------------------------------------------------- Shared shapes

/**
 * Which Tradier account a request is for: "live" (real money) or "paper"
 * (Tradier's sandbox: simulated fills, prices 15 minutes delayed). Every
 * request names one; nothing defaults to live.
 */
export type TradierAccountKind = "live" | "paper";
export const ACCOUNT_KINDS: readonly TradierAccountKind[] = ["paper", "live"];

export function isAccountKind(value: unknown): value is TradierAccountKind {
  return value === "live" || value === "paper";
}

export type OptionRight = "call" | "put";
export type OrderDuration = "day" | "gtc";
export type EntryType = "limit" | "market";
export type Bracket = "none" | "oto" | "otoco";

export type OrderSide =
  | "buy"
  | "sell"
  | "sell_short"
  | "buy_to_cover"
  | "buy_to_open"
  | "buy_to_close"
  | "sell_to_open"
  | "sell_to_close";

/** One option of a chain, as the page shows it. */
export interface ChainOption {
  /** OCC symbol, e.g. SPXW261211C06100000. */
  symbol: string;
  root: string;
  /** The underlying the order is sent under (SPX for an SPXW contract). */
  underlying: string;
  strike: number;
  right: OptionRight;
  /** YYYY-MM-DD. */
  expiration: string;
  bid: number | null;
  ask: number | null;
  last: number | null;
  delta: number | null;
}

export interface Quote {
  symbol: string;
  description: string | null;
  last: number | null;
  bid: number | null;
  ask: number | null;
  change: number | null;
  changePercent: number | null;
  open: number | null;
  high: number | null;
  low: number | null;
  volume: number | null;
  prevClose: number | null;
}

export interface Position {
  symbol: string;
  /** Signed: negative for a short position. */
  quantity: number;
  /** Signed like the quantity. */
  costBasis: number;
  dateAcquired: string | null;
}

/** An order as the page shows it (from Tradier's order list). */
export interface BrokerOrder {
  id: string;
  status: string;
  class: string;
  /** The underlying / stock symbol. */
  symbol: string | null;
  optionSymbol: string | null;
  side: string | null;
  quantity: number | null;
  type: string | null;
  price: number | null;
  stop: number | null;
  duration: string | null;
  avgFillPrice: number | null;
  execQuantity: number | null;
  createDate: string | null;
  transactionDate: string | null;
  tag: string | null;
  /** Tradier's own reason for a rejection, if any. */
  reason: string | null;
  strategy: string | null;
  legs: BrokerOrder[];
}

export const PENDING_STATUSES = ["open", "pending", "partially_filled"] as const;
export const FINAL_STATUSES = ["filled", "canceled", "rejected", "expired"] as const;

export function isPendingStatus(status: string | null | undefined): boolean {
  return (PENDING_STATUSES as readonly string[]).includes(String(status));
}

export function isFinalStatus(status: string | null | undefined): boolean {
  return (FINAL_STATUSES as readonly string[]).includes(String(status));
}

// ---------------------------------------------------------------- Numbers and prices

function isNum(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** Rounds to cents, the same way for positive and negative amounts. */
export function round2(value: number): number {
  return (Math.sign(value) * Math.round(Math.abs(value) * 100 + 1e-9)) / 100;
}

/**
 * The mid-price rule used everywhere: (bid + ask) / 2 when there is an ask
 * (a bid of 0 with a real ask is a real one-sided market), otherwise the last
 * trade when there is one, otherwise no price.
 */
export function midPrice(quote: { bid?: number | null; ask?: number | null; last?: number | null }): number | null {
  const { bid, ask, last } = quote;
  if (isNum(bid) && bid >= 0 && isNum(ask) && ask > 0) return (bid + ask) / 2;
  if (isNum(last) && last > 0) return last;
  return null;
}

function decimals(value: number): number {
  const text = String(value);
  if (text.includes("e-")) return Number(text.split("e-")[1]);
  return text.includes(".") ? text.split(".")[1].length : 0;
}

/** An order price as Tradier takes it: cents ("3.40"); a stock under $1 may use up to 4 decimals. */
export function formatOrderPrice(value: number, kind: "option" | "stock" = "option"): string {
  if (kind === "stock" && value < 1 && decimals(value) > 2) return String(Number(value.toFixed(4)));
  return value.toFixed(2);
}

function pricePrecisionProblem(value: number, kind: "option" | "stock", label: string): string | null {
  const allowed = kind === "stock" && value < 1 ? 4 : 2;
  return decimals(value) > allowed ? `${label} can have at most ${allowed} decimals.` : null;
}

// ---------------------------------------------------------------- Option symbols

/**
 * OCC symbol: root + YYMMDD + C/P + strike × 1000 padded to 8 digits, e.g.
 * occSymbol("SPXW", "2026-12-11", "call", 6100) = "SPXW261211C06100000".
 */
export function occSymbol(root: string, expiration: string, right: OptionRight, strike: number): string {
  const [year, month, day] = expiration.split("-");
  const strikeDigits = String(Math.round(strike * 1000)).padStart(8, "0");
  return `${root}${year.slice(2)}${month}${day}${right === "call" ? "C" : "P"}${strikeDigits}`;
}

/** The parts of an OCC symbol, or null when it is not one. The last 15 characters are fixed (date, C/P, strike). */
export function parseOcc(symbol: string): { root: string; expiration: string; right: OptionRight; strike: number } | null {
  if (typeof symbol !== "string" || symbol.length < 16 || symbol.length > 21) return null;
  const root = symbol.slice(0, -15);
  const match = /^(\d{2})(\d{2})(\d{2})([CP])(\d{8})$/.exec(symbol.slice(-15));
  if (!/^[A-Z][A-Z0-9]{0,5}$/.test(root) || !match) return null;
  const [, yy, mm, dd, cp, strikeDigits] = match;
  const month = Number(mm);
  const day = Number(dd);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const strike = Number(strikeDigits) / 1000;
  if (!(strike > 0)) return null;
  return { root, expiration: `20${yy}-${mm}-${dd}`, right: cp === "C" ? "call" : "put", strike };
}

export function isOptionSymbol(symbol: string): boolean {
  return parseOcc(symbol) !== null;
}

/** Index option roots that trade under another symbol (an SPXW contract trades under SPX). */
const ROOT_UNDERLYING: Record<string, string> = {
  SPXW: "SPX",
  SPXPM: "SPX",
  NDXP: "NDX",
  RUTW: "RUT",
  VIXW: "VIX",
};

/**
 * The underlying an option order is sent under (its `symbol` field): SPXW ->
 * SPX, NDXP -> NDX, RUTW -> RUT; an adjusted equity root such as AAPL1 -> AAPL;
 * any other root is its own underlying.
 */
export function underlyingForRoot(root: string): string {
  const mapped = ROOT_UNDERLYING[root];
  if (mapped) return mapped;
  const stripped = root.replace(/\d+$/, "");
  return stripped || root;
}

function strikeText(strike: number): string {
  return Number.isInteger(strike) ? String(strike) : String(Number(strike.toFixed(3)));
}

/** "SPXW 2026-12-11 6100 C" for an OCC symbol; a stock symbol is returned as it is. */
export function contractLabel(symbol: string): string {
  const occ = parseOcc(symbol);
  if (!occ) return symbol;
  return `${occ.root} ${occ.expiration} ${strikeText(occ.strike)} ${occ.right === "call" ? "C" : "P"}`;
}

/** Contract multiplier: 100 for an option, 1 for stock. */
export function multiplierFor(symbol: string): number {
  return isOptionSymbol(symbol) ? 100 : 1;
}

/** +1 for a buying side, -1 for a selling side. */
export function sideSign(side: string): 1 | -1 {
  return side.startsWith("buy") ? 1 : -1;
}

const STOCK_SYMBOL_RE = /^[A-Z][A-Z0-9./-]{0,9}$/;

export function isStockSymbol(symbol: string): boolean {
  return typeof symbol === "string" && STOCK_SYMBOL_RE.test(symbol) && !isOptionSymbol(symbol);
}

// ---------------------------------------------------------------- Tags

export const OWN_TAG_PREFIX = "ext-";
const TAG_RE = /^ext-[A-Za-z0-9-]{1,200}$/;

export function isOwnTagFormat(tag: string | null | undefined): boolean {
  return typeof tag === "string" && TAG_RE.test(tag);
}

/** "ext-20261210-k3j9x2a": the day (Eastern, YYYYMMDD) and a random part (letters and digits only). */
export function makeTag(day: string, random: string): string {
  const cleanDay = day.replace(/-/g, "");
  const cleanRandom = random.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 12) || "0";
  return `${OWN_TAG_PREFIX}${cleanDay}-${cleanRandom}`;
}

// ---------------------------------------------------------------- Tickets

/** Buy to open one option contract, optionally with a take-profit (OTO) and a stop-loss (OTOCO). */
export interface OptionTicket {
  kind: "option";
  optionSymbol: string;
  quantity: number;
  entry: EntryType;
  /** The limit price; null for a market entry. */
  price: number | null;
  /** The price TP / SL were worked out from (the limit price, or the mid for a market entry). */
  referencePrice: number | null;
  bracket: Bracket;
  takeProfit: number | null;
  stopLoss: number | null;
}

/** Sell a credit spread: sell to open the short strike, buy to open the long one, one ticket for a net credit. */
export interface SpreadTicket {
  kind: "spread";
  shortSymbol: string;
  longSymbol: string;
  quantity: number;
  entry: EntryType;
  /** The limit credit; null for market. */
  credit: number | null;
}

/** Buy or sell stock; a bracket (OTO / OTOCO) always has a buy entry. */
export interface StockTicket {
  kind: "stock";
  symbol: string;
  side: "buy" | "sell";
  quantity: number;
  entry: EntryType;
  price: number | null;
  referencePrice: number | null;
  bracket: Bracket;
  takeProfit: number | null;
  stopLoss: number | null;
}

/** Part of a held position to close; `quantity` is signed like the position. */
export interface CloseLeg {
  symbol: string;
  quantity: number;
}

/** Close (part of) one position at market. */
export interface CloseTicket extends CloseLeg {
  kind: "close";
}

/** Close the option legs of one spread together, as one multi-leg market order. */
export interface CloseLegsTicket {
  kind: "close-legs";
  legs: CloseLeg[];
}

export type Ticket = OptionTicket | SpreadTicket | StockTicket | CloseTicket | CloseLegsTicket;

/** The held positions a ticket closes (empty for a ticket that opens something). */
export function closingLegs(ticket: Ticket): CloseLeg[] {
  return ticket.kind === "close" ? [ticket] : ticket.kind === "close-legs" ? ticket.legs : [];
}

/** Tradier takes 2 to 4 legs in one multi-leg order. */
const MAX_LEGS = 4;

/**
 * The tickets that close these positions: one multi-leg order when they are
 * option legs on the same underlying, otherwise one order each (short legs
 * first, so a short is never left without its long).
 */
export function closeTickets(legs: CloseLeg[]): Ticket[] {
  const together: CloseLegsTicket = { kind: "close-legs", legs: legs.map(({ symbol, quantity }) => ({ symbol, quantity })) };
  if (ticketProblems(together).length === 0) return [together];
  return [...legs].sort((a, b) => a.quantity - b.quantity).map(({ symbol, quantity }) => ({ kind: "close", symbol, quantity }));
}

/** Upper bounds against a slipped finger; Tradier's own limits still apply. */
export const MAX_OPTION_CONTRACTS = 500;
export const MAX_STOCK_SHARES = 100_000;

function quantityProblem(quantity: unknown, max: number, unit: string): string | null {
  if (typeof quantity !== "number" || !Number.isInteger(quantity) || quantity <= 0) {
    return "The quantity must be a whole number above 0.";
  }
  if (quantity > max) return `At most ${max.toLocaleString("en-US")} ${unit} per order from this page.`;
  return null;
}

function bracketProblems(
  bracket: Bracket,
  reference: number | null,
  takeProfit: number | null,
  stopLoss: number | null,
  kind: "option" | "stock",
): string[] {
  if (bracket === "none") return [];
  const problems: string[] = [];
  if (!isNum(reference) || reference <= 0) {
    problems.push("A bracket needs an entry price to work out the take-profit and stop from.");
    return problems;
  }
  if (!isNum(takeProfit) || takeProfit <= reference) problems.push("The take-profit must be above the entry price.");
  else {
    const p = pricePrecisionProblem(takeProfit, kind, "The take-profit");
    if (p) problems.push(p);
  }
  if (bracket === "otoco") {
    if (!isNum(stopLoss) || stopLoss < 0.01) problems.push("The stop-loss must be at least 0.01.");
    else if (stopLoss >= reference) problems.push("The stop-loss must be below the entry price.");
    else {
      const p = pricePrecisionProblem(stopLoss, kind, "The stop-loss");
      if (p) problems.push(p);
    }
  }
  return problems;
}

function limitPriceProblems(entry: EntryType, price: number | null, kind: "option" | "stock"): string[] {
  if (entry === "market") return [];
  if (!isNum(price) || price <= 0) return ["A limit order needs a price above 0."];
  const p = pricePrecisionProblem(price, kind, "The price");
  return p ? [p] : [];
}

function shapeProblems(entry: unknown, bracket: unknown): string | null {
  if (entry !== "limit" && entry !== "market") return "Unknown order type.";
  if (bracket !== "none" && bracket !== "oto" && bracket !== "otoco") return "Unknown bracket.";
  return null;
}

function closeLegProblems(leg: CloseLeg): string[] {
  if (!leg || typeof leg.symbol !== "string") return ["Unknown position."];
  const option = isOptionSymbol(leg.symbol);
  if (!option && !isStockSymbol(leg.symbol)) return ["Unknown position."];
  if (!Number.isInteger(leg.quantity) || leg.quantity === 0) return ["Nothing to close."];
  if (!option && leg.quantity < 0) return ["A short stock position is not closed from this page."];
  const max = option ? MAX_OPTION_CONTRACTS : MAX_STOCK_SHARES;
  return Math.abs(leg.quantity) > max ? [`At most ${max.toLocaleString("en-US")} per order from this page.`] : [];
}

/** Everything wrong with a ticket, in words (empty when it may be sent). The server checks this again. */
export function ticketProblems(ticket: Ticket): string[] {
  if (!ticket || typeof ticket !== "object") return ["Invalid order ticket."];
  switch (ticket.kind) {
    case "option": {
      const problems: string[] = [];
      if (!isOptionSymbol(ticket.optionSymbol)) problems.push("Pick an option contract first.");
      const q = quantityProblem(ticket.quantity, MAX_OPTION_CONTRACTS, "contracts");
      if (q) problems.push(q);
      const shape = shapeProblems(ticket.entry, ticket.bracket);
      if (shape) return [...problems, shape];
      problems.push(...limitPriceProblems(ticket.entry, ticket.price, "option"));
      const reference = ticket.entry === "limit" ? ticket.price : ticket.referencePrice;
      problems.push(...bracketProblems(ticket.bracket, reference, ticket.takeProfit, ticket.stopLoss, "option"));
      return problems;
    }
    case "spread": {
      const problems: string[] = [];
      if (ticket.entry !== "limit" && ticket.entry !== "market") return ["Unknown order type."];
      const short = parseOcc(ticket.shortSymbol);
      const long = parseOcc(ticket.longSymbol);
      if (!short || !long) return ["Pick both the short and the long strike."];
      if (short.root !== long.root || short.expiration !== long.expiration || short.right !== long.right) {
        problems.push("Both legs must be the same root, expiration and side (calls or puts).");
      }
      problems.push(
        ...spreadProblems({
          shortStrike: short.strike,
          longStrike: long.strike,
          right: short.right,
          entry: ticket.entry,
          credit: ticket.credit,
        }),
      );
      const q = quantityProblem(ticket.quantity, MAX_OPTION_CONTRACTS, "spreads");
      if (q) problems.push(q);
      if (ticket.entry === "limit" && isNum(ticket.credit)) {
        const p = pricePrecisionProblem(ticket.credit, "option", "The credit");
        if (p) problems.push(p);
      }
      return problems;
    }
    case "stock": {
      const problems: string[] = [];
      if (!isStockSymbol(ticket.symbol)) problems.push("Enter a stock symbol.");
      if (ticket.side !== "buy" && ticket.side !== "sell") problems.push("Pick Buy or Sell.");
      const shape = shapeProblems(ticket.entry, ticket.bracket);
      if (shape) return [...problems, shape];
      const q = quantityProblem(ticket.quantity, MAX_STOCK_SHARES, "shares");
      if (q) problems.push(q);
      problems.push(...limitPriceProblems(ticket.entry, ticket.price, "stock"));
      if (ticket.bracket !== "none" && ticket.side !== "buy") problems.push("A bracket (OTO / OTOCO) always buys first.");
      const reference = ticket.entry === "limit" ? ticket.price : ticket.referencePrice;
      problems.push(...bracketProblems(ticket.bracket, reference, ticket.takeProfit, ticket.stopLoss, "stock"));
      return problems;
    }
    case "close":
      return closeLegProblems(ticket);
    case "close-legs": {
      if (!Array.isArray(ticket.legs) || ticket.legs.length < 2 || ticket.legs.length > MAX_LEGS) return [`A spread is closed with 2 to ${MAX_LEGS} legs.`];
      const problems = ticket.legs.flatMap(closeLegProblems);
      if (problems.length > 0) return problems;
      if (!ticket.legs.every((leg) => isOptionSymbol(leg.symbol))) return ["Only option legs are closed together."];
      if (new Set(ticket.legs.map((leg) => leg.symbol)).size !== ticket.legs.length) return ["Each leg must be a different contract."];
      if (new Set(ticket.legs.map((leg) => optionUnderlying(leg.symbol))).size > 1) return ["The legs must be on the same underlying."];
      return [];
    }
  }
}

// ---------------------------------------------------------------- Order payloads (form fields sent to Tradier)

export type OrderParams = Record<string, string>;

/** The `symbol` an option order goes under, from its OCC symbol. */
export function optionUnderlying(optionSymbol: string): string {
  const occ = parseOcc(optionSymbol);
  if (!occ) throw new Error("Not an option symbol.");
  return underlyingForRoot(occ.root);
}

/**
 * The exact form fields for a ticket, tag included. Throws on a ticket that
 * fails ticketProblems(), so a bad one can never be turned into a payload.
 */
export function buildOrderParams(ticket: Ticket, tag: string): OrderParams {
  const problems = ticketProblems(ticket);
  if (problems.length > 0) throw new Error(problems[0]);
  if (!isOwnTagFormat(tag)) throw new Error("Every order from this page needs an ext- tag.");

  switch (ticket.kind) {
    case "option": {
      const qty = String(ticket.quantity);
      if (ticket.bracket === "none") {
        return {
          class: "option",
          symbol: optionUnderlying(ticket.optionSymbol),
          option_symbol: ticket.optionSymbol,
          side: "buy_to_open",
          quantity: qty,
          type: ticket.entry,
          ...(ticket.entry === "limit" ? { price: formatOrderPrice(ticket.price!) } : {}),
          duration: "day",
          tag,
        };
      }
      const params: OrderParams = {
        class: ticket.bracket,
        duration: "day",
        "option_symbol[0]": ticket.optionSymbol,
        "side[0]": "buy_to_open",
        "quantity[0]": qty,
        "type[0]": ticket.entry,
        ...(ticket.entry === "limit" ? { "price[0]": formatOrderPrice(ticket.price!) } : {}),
        "option_symbol[1]": ticket.optionSymbol,
        "side[1]": "sell_to_close",
        "quantity[1]": qty,
        "type[1]": "limit",
        "price[1]": formatOrderPrice(ticket.takeProfit!),
      };
      if (ticket.bracket === "otoco") {
        params["option_symbol[2]"] = ticket.optionSymbol;
        params["side[2]"] = "sell_to_close";
        params["quantity[2]"] = qty;
        params["type[2]"] = "stop";
        params["stop[2]"] = formatOrderPrice(ticket.stopLoss!);
      }
      params.tag = tag;
      return params;
    }
    case "spread": {
      const qty = String(ticket.quantity);
      return {
        class: "multileg",
        symbol: optionUnderlying(ticket.shortSymbol),
        type: ticket.entry === "limit" ? "credit" : "market",
        ...(ticket.entry === "limit" ? { price: formatOrderPrice(ticket.credit!) } : {}),
        duration: "day",
        "option_symbol[0]": ticket.shortSymbol,
        "side[0]": "sell_to_open",
        "quantity[0]": qty,
        "option_symbol[1]": ticket.longSymbol,
        "side[1]": "buy_to_open",
        "quantity[1]": qty,
        tag,
      };
    }
    case "stock": {
      const qty = String(ticket.quantity);
      if (ticket.bracket === "none") {
        return {
          class: "equity",
          symbol: ticket.symbol,
          side: ticket.side,
          quantity: qty,
          type: ticket.entry,
          ...(ticket.entry === "limit" ? { price: formatOrderPrice(ticket.price!, "stock") } : {}),
          duration: "day",
          tag,
        };
      }
      const params: OrderParams = {
        class: ticket.bracket,
        duration: "day",
        "symbol[0]": ticket.symbol,
        "side[0]": "buy",
        "quantity[0]": qty,
        "type[0]": ticket.entry,
        ...(ticket.entry === "limit" ? { "price[0]": formatOrderPrice(ticket.price!, "stock") } : {}),
        "symbol[1]": ticket.symbol,
        "side[1]": "sell",
        "quantity[1]": qty,
        "type[1]": "limit",
        "price[1]": formatOrderPrice(ticket.takeProfit!, "stock"),
      };
      if (ticket.bracket === "otoco") {
        params["symbol[2]"] = ticket.symbol;
        params["side[2]"] = "sell";
        params["quantity[2]"] = qty;
        params["type[2]"] = "stop";
        params["stop[2]"] = formatOrderPrice(ticket.stopLoss!, "stock");
      }
      params.tag = tag;
      return params;
    }
    case "close": {
      const qty = String(Math.abs(ticket.quantity));
      if (isOptionSymbol(ticket.symbol)) {
        return {
          class: "option",
          symbol: optionUnderlying(ticket.symbol),
          option_symbol: ticket.symbol,
          side: closeSide(ticket),
          quantity: qty,
          type: "market",
          duration: "day",
          tag,
        };
      }
      return { class: "equity", symbol: ticket.symbol, side: closeSide(ticket), quantity: qty, type: "market", duration: "day", tag };
    }
    case "close-legs": {
      const params: OrderParams = { class: "multileg", symbol: optionUnderlying(ticket.legs[0].symbol), type: "market", duration: "day" };
      ticket.legs.forEach((leg, i) => {
        params[`option_symbol[${i}]`] = leg.symbol;
        params[`side[${i}]`] = closeSide(leg);
        params[`quantity[${i}]`] = String(Math.abs(leg.quantity));
      });
      params.tag = tag;
      return params;
    }
  }
}

/** The side that closes a held position. */
function closeSide(leg: CloseLeg): OrderSide {
  if (!isOptionSymbol(leg.symbol)) return "sell";
  return leg.quantity > 0 ? "sell_to_close" : "buy_to_close";
}

/** The legs of a ticket that trade against what the account holds right away (a bracket's TP / SL only close what its entry opens). */
export function immediateLegs(ticket: Ticket): { symbol: string; side: OrderSide; quantity: number }[] {
  switch (ticket.kind) {
    case "option":
      return [{ symbol: ticket.optionSymbol, side: "buy_to_open", quantity: ticket.quantity }];
    case "spread":
      return [
        { symbol: ticket.shortSymbol, side: "sell_to_open", quantity: ticket.quantity },
        { symbol: ticket.longSymbol, side: "buy_to_open", quantity: ticket.quantity },
      ];
    case "stock":
      return [{ symbol: ticket.symbol, side: ticket.bracket === "none" ? ticket.side : "buy", quantity: ticket.quantity }];
    case "close":
    case "close-legs":
      return closingLegs(ticket).map((leg) => ({ symbol: leg.symbol, side: closeSide(leg), quantity: Math.abs(leg.quantity) }));
  }
}

/** Every symbol a ticket's order touches (for the order log). */
export function ticketSymbols(ticket: Ticket): string[] {
  return [...new Set(immediateLegs(ticket).map((leg) => leg.symbol))];
}

// ---------------------------------------------------------------- Words for the confirmation

function dollars(value: number, kind: "option" | "stock" = "option"): string {
  return `$${formatOrderPrice(value, kind)}`;
}

const SIDE_WORDS: Record<string, string> = {
  buy: "buy",
  sell: "sell",
  sell_short: "sell short",
  buy_to_cover: "buy to cover",
  buy_to_open: "buy to open",
  buy_to_close: "buy to close",
  sell_to_open: "sell to open",
  sell_to_close: "sell to close",
};

export function sideWords(side: string | null | undefined): string {
  return side ? (SIDE_WORDS[side] ?? side.replace(/_/g, " ")) : "—";
}

/** The start of describeTicket's sentence, for pages that show only the order itself. */
export const DESCRIPTION_HEAD_RE = /^Send a (?:real|paper) \w+ order to your (?:LIVE|paper) account: /;

/**
 * The order in one sentence, for the confirmation, e.g. "Send a real LIMIT
 * order to your LIVE account: buy 2 x SPXW 2026-12-11 6100 C at $3.40
 * (TP $5.10, SL $1.70)?" (on the paper account: "Send a paper LIMIT order to
 * your paper account: …").
 */
export function describeTicket(ticket: Ticket, account: TradierAccountKind = "live"): string {
  const head = (entry: EntryType) =>
    account === "live" ? `Send a real ${entry.toUpperCase()} order to your LIVE account:` : `Send a paper ${entry.toUpperCase()} order to your paper account:`;
  switch (ticket.kind) {
    case "option": {
      const at = ticket.entry === "limit" ? ` at ${dollars(ticket.price!)}` : " at market";
      const bracket =
        ticket.bracket === "oto"
          ? ` (TP ${dollars(ticket.takeProfit!)})`
          : ticket.bracket === "otoco"
            ? ` (TP ${dollars(ticket.takeProfit!)}, SL ${dollars(ticket.stopLoss!)})`
            : "";
      return `${head(ticket.entry)} buy ${ticket.quantity} x ${contractLabel(ticket.optionSymbol)}${at}${bracket}?`;
    }
    case "spread": {
      const short = parseOcc(ticket.shortSymbol)!;
      const long = parseOcc(ticket.longSymbol)!;
      const kind = short.right === "call" ? "call" : "put";
      const at = ticket.entry === "limit" ? ` for a ${dollars(ticket.credit!)} credit` : " at market";
      return `${head(ticket.entry)} sell ${ticket.quantity} x ${short.root} ${short.expiration} ${strikeText(short.strike)}/${strikeText(long.strike)} ${kind} credit spread (sell ${strikeText(short.strike)}, buy ${strikeText(long.strike)})${at}?`;
    }
    case "stock": {
      const at = ticket.entry === "limit" ? ` at ${dollars(ticket.price!, "stock")}` : " at market";
      const bracket =
        ticket.bracket === "oto"
          ? ` (TP ${dollars(ticket.takeProfit!, "stock")})`
          : ticket.bracket === "otoco"
            ? ` (TP ${dollars(ticket.takeProfit!, "stock")}, SL ${dollars(ticket.stopLoss!, "stock")})`
            : "";
      return `${head(ticket.entry)} ${ticket.bracket === "none" ? ticket.side : "buy"} ${ticket.quantity} x ${ticket.symbol}${at}${bracket}?`;
    }
    case "close": {
      const [leg] = immediateLegs(ticket);
      return `${head("market")} ${sideWords(leg.side)} ${leg.quantity} x ${contractLabel(ticket.symbol)} (close)?`;
    }
    case "close-legs": {
      const legs = immediateLegs(ticket).map((leg) => `${sideWords(leg.side)} ${leg.quantity} x ${contractLabel(leg.symbol)}`);
      return `${head("market")} ${legs.join(", ")} (close all ${legs.length} legs together)?`;
    }
  }
}

// ---------------------------------------------------------------- Brackets (OTO / OTOCO)

/**
 * Take-profit and stop from the entry price: a percent each, unless an exact
 * price is given (an exact price wins). The stop never goes below 0.01.
 */
export function bracketPrices(input: {
  entry: number | null;
  takeProfitPercent: number;
  stopLossPercent: number;
  takeProfitPrice?: number | null;
  stopLossPrice?: number | null;
}): { takeProfit: number | null; stopLoss: number | null } {
  const { entry } = input;
  const exactTp = isNum(input.takeProfitPrice) && input.takeProfitPrice > 0 ? input.takeProfitPrice : null;
  const exactSl = isNum(input.stopLossPrice) && input.stopLossPrice > 0 ? input.stopLossPrice : null;
  const hasEntry = isNum(entry) && entry > 0;
  const takeProfit = exactTp ?? (hasEntry ? round2(entry * (1 + input.takeProfitPercent / 100)) : null);
  const rawStop = exactSl ?? (hasEntry ? round2(entry * (1 - input.stopLossPercent / 100)) : null);
  return { takeProfit, stopLoss: rawStop === null ? null : Math.max(0.01, round2(rawStop)) };
}

/** Entry cost, profit at TP, loss at SL and reward:risk of a bought position (prices × multiplier × quantity). */
export function bracketEconomics(input: {
  entry: number | null;
  takeProfit: number | null;
  stopLoss: number | null;
  quantity: number;
  multiplier: number;
}): { cost: number | null; profitAtTp: number | null; lossAtSl: number | null; rewardRisk: number | null } {
  const { entry, takeProfit, stopLoss, quantity, multiplier } = input;
  if (!isNum(entry) || entry <= 0 || !(quantity > 0)) return { cost: null, profitAtTp: null, lossAtSl: null, rewardRisk: null };
  const size = multiplier * quantity;
  const cost = round2(entry * size);
  const profitAtTp = isNum(takeProfit) ? round2((takeProfit - entry) * size) : null;
  const lossAtSl = isNum(stopLoss) ? round2((entry - stopLoss) * size) : null;
  const rewardRisk = profitAtTp !== null && lossAtSl !== null && lossAtSl > 0 ? profitAtTp / lossAtSl : null;
  return { cost, profitAtTp, lossAtSl, rewardRisk };
}

// ---------------------------------------------------------------- Credit spreads

type PriceLike = { bid?: number | null; ask?: number | null; last?: number | null };

/** The spread's credit three ways: natural (short bid − long ask), mid (short mid − long mid) and far (short ask − long bid), in cents. */
export function spreadCredits(short: PriceLike, long: PriceLike): { natural: number | null; mid: number | null; far: number | null } {
  const natural = isNum(short.bid) && isNum(long.ask) ? round2(short.bid - long.ask) : null;
  const shortMid = midPrice(short);
  const longMid = midPrice(long);
  const mid = shortMid !== null && longMid !== null ? round2(shortMid - longMid) : null;
  const far = isNum(short.ask) && isNum(long.bid) ? round2(short.ask - long.bid) : null;
  return { natural, mid, far };
}

/** Max profit / loss, break-even and return on risk of a credit spread. */
export function spreadEconomics(input: {
  shortStrike: number;
  longStrike: number;
  right: OptionRight;
  credit: number | null;
  quantity: number;
}): { width: number; maxProfit: number | null; maxLoss: number | null; breakEven: number | null; returnOnRisk: number | null } {
  const width = round2(Math.abs(input.longStrike - input.shortStrike));
  const { credit, quantity } = input;
  if (!isNum(credit) || !(quantity > 0)) return { width, maxProfit: null, maxLoss: null, breakEven: null, returnOnRisk: null };
  const maxProfit = round2(credit * 100 * quantity);
  const maxLoss = round2((width - credit) * 100 * quantity);
  const breakEven = round2(input.right === "call" ? input.shortStrike + credit : input.shortStrike - credit);
  const risk = width - credit;
  const returnOnRisk = risk > 0 ? credit / risk : null;
  return { width, maxProfit, maxLoss, breakEven, returnOnRisk };
}

/** Default short strike: the nearest out-of-the-money strike to spot (at / above spot for a call, at / below for a put). */
export function defaultShortStrike(strikes: number[], spot: number | null, right: OptionRight): number | null {
  if (!isNum(spot) || strikes.length === 0) return null;
  const sorted = [...new Set(strikes)].sort((a, b) => a - b);
  if (right === "call") return sorted.find((s) => s >= spot) ?? null;
  return [...sorted].reverse().find((s) => s <= spot) ?? null;
}

/**
 * The long strike for a width: the strike that far away if listed, else the
 * nearest listed beyond it, else the farthest there is (above the short for a
 * call, below for a put). Null when nothing is further out than the short.
 */
export function pickLongStrike(strikes: number[], shortStrike: number, width: number, right: OptionRight): number | null {
  if (!(width > 0)) return null;
  const sorted = [...new Set(strikes)].sort((a, b) => a - b);
  const eps = 1e-9;
  if (right === "call") {
    const beyondShort = sorted.filter((s) => s > shortStrike + eps);
    if (beyondShort.length === 0) return null;
    const target = shortStrike + width;
    return beyondShort.find((s) => s >= target - eps) ?? beyondShort[beyondShort.length - 1];
  }
  const beyondShort = sorted.filter((s) => s < shortStrike - eps);
  if (beyondShort.length === 0) return null;
  const target = shortStrike - width;
  return [...beyondShort].reverse().find((s) => s <= target + eps) ?? beyondShort[0];
}

/** Why a credit spread may not be sent (empty when it may). */
export function spreadProblems(input: {
  shortStrike: number | null;
  longStrike: number | null;
  right: OptionRight;
  entry: EntryType;
  credit: number | null;
}): string[] {
  const { shortStrike, longStrike, right, entry, credit } = input;
  if (!isNum(shortStrike) || !isNum(longStrike)) return ["Pick both the short and the long strike."];
  const problems: string[] = [];
  const further = right === "call" ? longStrike > shortStrike : longStrike < shortStrike;
  if (!further) problems.push("The long strike must be further out of the money than the short strike.");
  const width = Math.abs(longStrike - shortStrike);
  if (entry === "limit") {
    if (!isNum(credit) || credit <= 0) problems.push("Enter a limit credit above 0.");
    else if (credit >= width) problems.push("The credit must be less than the spread's width.");
  }
  return problems;
}

// ---------------------------------------------------------------- Positions: P/L and ownership

/** Unrealised P/L = sign(qty) × last × |qty| × multiplier − cost_basis (cost_basis is signed like the quantity). */
export function unrealizedPnl(input: { quantity: number; last: number | null; costBasis: number; multiplier: number }): number | null {
  const { quantity, last, costBasis, multiplier } = input;
  if (!isNum(last) || !isNum(quantity) || !isNum(costBasis)) return null;
  return round2(Math.sign(quantity) * last * Math.abs(quantity) * multiplier - costBasis);
}

/** The part of a held position this page opened: the ledger's quantity when it has the same sign, at most what is held. */
export function ownedPart(held: number, ledger: number | null | undefined): number {
  const own = isNum(ledger) ? ledger : 0;
  if (held === 0 || own === 0 || Math.sign(own) !== Math.sign(held)) return 0;
  return Math.sign(held) * Math.min(Math.abs(own), Math.abs(held));
}

/** What one order's fills did to one contract. */
export interface OrderFill {
  orderId: string;
  symbol: string;
  /** Signed: buys +, sells −. */
  quantity: number;
  /** Opened (or added to) a position, rather than closing one. */
  opens: boolean;
  /** When it filled (ms). */
  at: number;
}

/** The opening fills still open, oldest first: a later fill the other way uses up the oldest of the same contract. */
export function openFills(fills: OrderFill[]): OrderFill[] {
  const lots: OrderFill[] = [];
  for (const fill of [...fills].sort((a, b) => a.at - b.at)) {
    let left = fill.quantity;
    for (const lot of lots) {
      if (lot.symbol !== fill.symbol || lot.quantity * left >= 0) continue;
      const used = Math.sign(left) * Math.min(Math.abs(lot.quantity), Math.abs(left));
      lot.quantity += used;
      left -= used;
    }
    // What is left of a closing fill closed something opened earlier than these fills go.
    if (fill.opens && left !== 0) lots.push({ ...fill, quantity: left });
  }
  return lots.filter((lot) => lot.quantity !== 0);
}

/** The part of a held position one order opened. */
export interface PositionPart {
  /** Signed like the position. */
  quantity: number;
  own: boolean;
  /** Null when no known order opened it (e.g. it was opened on an earlier day by another app). */
  orderId: string | null;
}

/**
 * Splits a held position (Tradier nets them per contract) by the order that
 * opened it. `own` is this page's signed part of it (see ownedPart): it is
 * matched to this page's open fills and the rest to the others', newest first.
 */
export function splitByOrder(position: Pick<Position, "symbol" | "quantity">, own: number, ownOpen: OrderFill[], otherOpen: OrderFill[]): PositionPart[] {
  const parts: PositionPart[] = [];
  const sign = Math.sign(position.quantity);
  const take = (quantity: number, isOwn: boolean, open: OrderFill[]) => {
    let left = Math.abs(quantity);
    for (const fill of [...open].reverse()) {
      if (left === 0) break;
      if (fill.symbol !== position.symbol || Math.sign(fill.quantity) !== sign) continue;
      const used = Math.min(left, Math.abs(fill.quantity));
      parts.push({ quantity: sign * used, own: isOwn, orderId: fill.orderId });
      left -= used;
    }
    if (left > 0) parts.push({ quantity: sign * left, own: isOwn, orderId: null });
  };
  take(own, true, ownOpen);
  take(position.quantity - own, false, otherOpen);
  return parts;
}

/** A contract an order touches that the account already holds. */
export interface HeldConflict {
  symbol: string;
  /** The account's signed quantity. */
  held: number;
  /** The signed part of it this page opened. */
  own: number;
  side: OrderSide;
  quantity: number;
  /** The order would reduce or flip the position. */
  reduces: boolean;
  /** It would reduce or flip more than this page's own part: possibly an automated strategy's position. */
  foreign: boolean;
}

/** Tradier nets positions per contract: every held contract an order touches, and whether it would cut into a position this page did not open. */
export function findHeldConflicts(
  legs: { symbol: string; side: OrderSide; quantity: number }[],
  positions: Position[],
  ledger: Record<string, number>,
): HeldConflict[] {
  const conflicts: HeldConflict[] = [];
  for (const leg of legs) {
    const position = positions.find((p) => p.symbol === leg.symbol);
    if (!position || position.quantity === 0) continue;
    const held = position.quantity;
    const own = ownedPart(held, ledger[leg.symbol]);
    const reduces = sideSign(leg.side) * held < 0;
    conflicts.push({
      symbol: leg.symbol,
      held,
      own,
      side: leg.side,
      quantity: leg.quantity,
      reduces,
      foreign: reduces && leg.quantity > Math.abs(own),
    });
  }
  return conflicts;
}

/** "long 3" / "short 2". */
export function heldWords(quantity: number): string {
  return `${quantity < 0 ? "short" : "long"} ${Math.abs(quantity)}`;
}

// ---------------------------------------------------------------- Orders: net fill, edit rules

/** The price an order or a leg filled at; null before its first fill, when Tradier sends 0. */
export function filledPrice(order: Pick<BrokerOrder, "avgFillPrice" | "execQuantity">): number | null {
  if (!isNum(order.avgFillPrice)) return null;
  return order.avgFillPrice > 0 || (order.execQuantity ?? 0) > 0 ? order.avgFillPrice : null;
}

/**
 * How many spreads a multileg order is for: the size its legs have in common.
 * Tradier's own order quantity adds the legs up (a 1-lot vertical says 2), so
 * it must not be shown or divided by.
 */
export function spreadQuantity(order: Pick<BrokerOrder, "legs">): number | null {
  const divisor = (a: number, b: number): number => (b === 0 ? a : divisor(b, a % b));
  const sizes = order.legs.map((leg) => leg.quantity ?? 0);
  if (sizes.length === 0 || sizes.some((size) => !Number.isInteger(size) || size <= 0)) return null;
  return sizes.reduce(divisor);
}

/**
 * A multileg order's net fill per spread, null until every leg has a fill.
 * Tradier's top-level avg_fill_price has the wrong sign, so the net is
 * recomputed from the legs (sells +, buys −) and returned as a magnitude; the
 * order's type (credit / debit) gives the direction.
 */
export function multilegNetFill(order: Pick<BrokerOrder, "legs">): number | null {
  const spreads = spreadQuantity(order);
  if (spreads === null) return null;
  let net = 0;
  for (const leg of order.legs) {
    const fill = filledPrice(leg);
    if (fill === null || !leg.side) return null;
    net += -sideSign(leg.side) * fill * ((leg.quantity ?? 0) / spreads);
  }
  return round2(Math.abs(net));
}

/** Why an order cannot be edited (null when it can): only a single-leg limit or stop order can. */
export function editBlockedReason(order: Pick<BrokerOrder, "class" | "type" | "legs" | "status">): string | null {
  if (!isPendingStatus(order.status)) return "Only a working order can be edited.";
  if ((order.legs?.length ?? 0) > 0 || !["option", "equity"].includes(order.class)) {
    return "A multi-leg or bracket order cannot be edited: cancel it and place it again.";
  }
  if (order.type !== "limit" && order.type !== "stop") return "Only a limit or stop order can be edited.";
  return null;
}

export interface OrderEdit {
  /** The new limit price (limit orders) or stop (stop orders). */
  price: number;
  duration: OrderDuration;
}

/** Why an edit may not be sent (empty when it may). Tradier changes price (or stop) and duration, never quantity. */
export function editProblems(order: Pick<BrokerOrder, "class" | "type" | "legs" | "status" | "price" | "stop" | "duration">, edit: OrderEdit): string[] {
  const blocked = editBlockedReason(order);
  if (blocked) return [blocked];
  const problems: string[] = [];
  if (!isNum(edit.price) || edit.price <= 0) problems.push(order.type === "stop" ? "Enter a stop above 0." : "Enter a price above 0.");
  else {
    const p = pricePrecisionProblem(edit.price, order.class === "equity" ? "stock" : "option", "The price");
    if (p) problems.push(p);
  }
  if (edit.duration !== "day" && edit.duration !== "gtc") problems.push("Duration must be day or gtc.");
  const current = order.type === "stop" ? order.stop : order.price;
  if (problems.length === 0 && isNum(current) && round2(current) === round2(edit.price) && order.duration === edit.duration) {
    problems.push("That is the same as the current order: nothing to change.");
  }
  return problems;
}

/** The form fields of a modify request: the order's type, the duration and the new price (or stop). */
export function buildModifyParams(order: Pick<BrokerOrder, "class" | "type">, edit: OrderEdit): OrderParams {
  const kind = order.class === "equity" ? "stock" : "option";
  return {
    type: String(order.type),
    duration: edit.duration,
    ...(order.type === "stop" ? { stop: formatOrderPrice(edit.price, kind) } : { price: formatOrderPrice(edit.price, kind) }),
  };
}

// ---------------------------------------------------------------- Spreads: their usual names

/** "SPX Put Credit Spread", "SPY Iron Condor"… for a position's option legs (signed, short −); null when the shape has no usual name. */
export function spreadName(legs: CloseLeg[]): string | null {
  const parts = legs.flatMap(({ symbol, quantity }) => {
    const occ = parseOcc(symbol);
    return occ ? [{ ...occ, short: quantity < 0 }] : [];
  });
  const size = Math.abs(legs[0]?.quantity ?? 0);
  if (parts.length !== legs.length || parts.length < 2 || legs.some((leg) => Math.abs(leg.quantity) !== size)) return null;
  const underlying = underlyingForRoot(parts[0].root);
  if (parts.some((leg) => underlyingForRoot(leg.root) !== underlying)) return null;
  const sameDay = parts.every((leg) => leg.expiration === parts[0].expiration);

  if (parts.length === 2) {
    const [a, b] = parts;
    if (a.right !== b.right) {
      if (!sameDay || a.short !== b.short) return null;
      return `${underlying} ${a.short ? "Short" : "Long"} ${a.strike === b.strike ? "Straddle" : "Strangle"}`;
    }
    if (a.short === b.short) return null;
    const right = a.right === "call" ? "Call" : "Put";
    if (!sameDay) return `${underlying} ${right} ${a.strike === b.strike ? "Calendar" : "Diagonal"}`;
    const [short, long] = a.short ? [a, b] : [b, a];
    if (short.strike === long.strike) return null;
    const credit = a.right === "call" ? short.strike < long.strike : short.strike > long.strike;
    return `${underlying} ${right} ${credit ? "Credit" : "Debit"} Spread`;
  }

  if (parts.length === 4 && sameDay) {
    const find = (right: OptionRight, short: boolean) => parts.filter((leg) => leg.right === right && leg.short === short);
    const [shortPut, longPut, shortCall, longCall] = [find("put", true), find("put", false), find("call", true), find("call", false)];
    if ([shortPut, longPut, shortCall, longCall].some((found) => found.length !== 1)) return null;
    if (longPut[0].strike < shortPut[0].strike && shortCall[0].strike < longCall[0].strike) {
      return `${underlying} ${shortPut[0].strike === shortCall[0].strike ? "Iron Butterfly" : "Iron Condor"}`;
    }
  }
  return null;
}

/**
 * A multi-leg order's legs as the position they open or close (short −, so a
 * leg that buys to close is the short one), short legs first.
 */
export function orderLegs(order: Pick<BrokerOrder, "legs" | "quantity">): (CloseLeg & { side: string | null; filled: number | null })[] {
  return order.legs
    .map((leg) => {
      const side = leg.side ?? "";
      const size = leg.quantity ?? order.quantity ?? 1;
      return {
        symbol: leg.optionSymbol ?? leg.symbol ?? "",
        side: leg.side,
        quantity: sideSign(side) * (isOpeningSide(side) ? 1 : -1) * size,
        filled: filledPrice(leg),
      };
    })
    .sort((a, b) => Math.sign(a.quantity) - Math.sign(b.quantity) || a.symbol.localeCompare(b.symbol));
}

/** A multi-leg order's name: "SPX Put Credit Spread", or "Close SPX Put Credit Spread" for the order that closes one. */
export function multilegTitle(order: Pick<BrokerOrder, "legs" | "quantity" | "symbol">): string {
  const legs = orderLegs(order);
  const closing = legs.filter((leg) => leg.side !== null && !isOpeningSide(leg.side)).length;
  const mixed = closing > 0 && closing < legs.length;
  const name = (mixed ? null : spreadName(legs)) ?? `${order.symbol ?? ""} ${legs.length}-leg order`.trim();
  return closing === legs.length && closing > 0 ? `Close ${name}` : name;
}

// ---------------------------------------------------------------- Orders: P/L of this page's own orders

const OPENING_SIDES = new Set(["buy", "sell_short", "buy_to_open", "sell_to_open"]);

/** True for a side that opens (or adds to) a position; false for one that closes it. */
export function isOpeningSide(side: string): boolean {
  return OPENING_SIDES.has(side);
}

/** Contracts still to fill in working orders that close something, per contract (a bracket's own exits do not count). */
export function workingCloses(orders: BrokerOrder[]): Record<string, number> {
  const working: Record<string, number> = {};
  for (const order of orders) {
    if (!isPendingStatus(order.status) || !["option", "equity", "multileg"].includes(order.class)) continue;
    const legs = order.legs.length > 0 ? order.legs : [order];
    for (const leg of legs) {
      const symbol = leg.optionSymbol ?? leg.symbol;
      if (!symbol || !leg.side || isOpeningSide(leg.side)) continue;
      const left = (leg.quantity ?? order.quantity ?? 0) - executedQuantity(leg, order.legs.length > 0 ? order : null);
      if (left > 0) working[symbol] = (working[symbol] ?? 0) + left;
    }
  }
  return working;
}

export interface OrderPnl {
  /** Anything of it filled. */
  filled: boolean;
  /** P/L locked in on the part already closed (by its own take-profit / stop leg, or a later close from this page). */
  realized: number;
  /** P/L of the part still open, at the current mark; null when a mark is missing. */
  unrealized: number | null;
  /** Contracts / shares still open (a spread counts once, not per leg). */
  openQuantity: number;
  /** The same per contract, signed (short −). */
  open: CloseLeg[];
  /** For a closing order: the opening orders its fills were matched to (its P/L is counted on those). */
  closes: string[];
  /** Part of it could not be priced: a fill without a price, a close of something not opened on today's list, or a position closed outside this page. */
  incomplete: boolean;
}

/** A fill still open: what one opening leg added. */
interface Lot {
  orderId: string;
  symbol: string;
  quantity: number;
  price: number;
  sign: 1 | -1;
  multiplier: number;
  /** When the order last changed (ms). */
  at: number;
}

/** A fresh fill may not show in the positions yet: it is not trimmed for this long. */
const FILL_SETTLE_MS = 2 * 60_000;

function executedQuantity(leg: BrokerOrder, parent: BrokerOrder | null): number {
  if (isNum(leg.execQuantity)) return leg.execQuantity;
  const filled = leg.status === "filled" || (parent !== null && parent.class === "multileg" && parent.status === "filled");
  return filled && isNum(leg.quantity) ? leg.quantity : 0;
}

/**
 * P/L of each of this page's own orders, from their fills. Each opening fill
 * is a lot; a closing fill (an OTO / OTOCO exit leg, or a later close from
 * this page) uses up the oldest open lots of the same contract first, and the
 * P/L is counted on the order that opened them. What is still open is valued
 * at `marks`. With `ownHeld` (this page's signed part of each held position,
 * from a real positions read), lots beyond what is still held were closed
 * outside this page (expired, closed elsewhere): their P/L is not known, so the
 * order is marked incomplete.
 */
export function ownOrderPnl(
  orders: BrokerOrder[],
  marks: Record<string, number | null>,
  ownHeld: Record<string, number> | null,
  now = Date.now(),
): Record<string, OrderPnl> {
  const result: Record<string, OrderPnl> = {};
  const pnlOf = (id: string) => (result[id] ??= { filled: false, realized: 0, unrealized: 0, openQuantity: 0, open: [], closes: [], incomplete: false });
  const lots: Lot[] = [];

  const sorted = [...orders].sort((a, b) => String(a.createDate ?? "").localeCompare(String(b.createDate ?? "")));
  for (const order of sorted) {
    const own = pnlOf(order.id);
    const at = Date.parse(order.transactionDate ?? order.createDate ?? "") || now;
    const legs = order.legs.length > 0 ? order.legs : [order];
    for (const leg of legs) {
      const quantity = executedQuantity(leg, order.legs.length > 0 ? order : null);
      const symbol = leg.optionSymbol ?? leg.symbol;
      if (!(quantity > 0) || !symbol || !leg.side) continue;
      own.filled = true;
      const price = leg.avgFillPrice;
      if (!isNum(price)) {
        own.incomplete = true;
        continue;
      }
      const sign = sideSign(leg.side);
      const multiplier = multiplierFor(symbol);
      if (isOpeningSide(leg.side)) {
        lots.push({ orderId: order.id, symbol, quantity, price, sign, multiplier, at });
        continue;
      }
      let remaining = quantity;
      for (const lot of lots) {
        if (remaining === 0) break;
        if (lot.symbol !== symbol || lot.sign === sign || lot.quantity === 0) continue;
        const used = Math.min(lot.quantity, remaining);
        pnlOf(lot.orderId).realized += lot.sign * (price - lot.price) * used * multiplier;
        lot.quantity -= used;
        remaining -= used;
        if (lot.orderId !== order.id && !own.closes.includes(lot.orderId)) own.closes.push(lot.orderId);
      }
      if (remaining > 0) own.incomplete = true;
    }
  }

  // Lots beyond this page's part of what is held were closed outside this page (oldest first).
  if (ownHeld) {
    for (const symbol of new Set(lots.filter((l) => l.quantity > 0).map((l) => l.symbol))) {
      const open = lots.filter((l) => l.symbol === symbol && l.quantity > 0);
      if (open.some((l) => now - l.at < FILL_SETTLE_MS)) continue;
      const net = open.reduce((sum, l) => sum + l.sign * l.quantity, 0);
      if (net === 0) continue;
      const held = ownHeld[symbol] ?? 0;
      const allowed = Math.sign(held) === Math.sign(net) ? Math.min(Math.abs(held), Math.abs(net)) : 0;
      let trim = Math.abs(net) - allowed;
      for (const lot of open) {
        if (trim === 0) break;
        if (lot.sign !== Math.sign(net)) continue;
        const used = Math.min(lot.quantity, trim);
        lot.quantity -= used;
        trim -= used;
        pnlOf(lot.orderId).incomplete = true;
      }
    }
  }

  const openBySymbol = new Map<string, Map<string, number>>();
  for (const lot of lots) {
    if (lot.quantity === 0) continue;
    const own = pnlOf(lot.orderId);
    const perSymbol = openBySymbol.get(lot.orderId) ?? new Map<string, number>();
    perSymbol.set(lot.symbol, (perSymbol.get(lot.symbol) ?? 0) + lot.sign * lot.quantity);
    openBySymbol.set(lot.orderId, perSymbol);
    const mark = marks[lot.symbol];
    if (!isNum(mark)) own.unrealized = null;
    else if (own.unrealized !== null) own.unrealized += lot.sign * (mark - lot.price) * lot.quantity * lot.multiplier;
  }
  for (const [id, value] of Object.entries(result)) {
    value.open = [...(openBySymbol.get(id) ?? [])].map(([symbol, quantity]) => ({ symbol, quantity }));
    value.openQuantity = Math.max(0, ...value.open.map((leg) => Math.abs(leg.quantity)));
    value.realized = round2(value.realized);
    if (value.unrealized !== null) value.unrealized = round2(value.unrealized);
  }
  return result;
}

/** The account id shown on screen: only its last four characters ("…1234"). */
export function maskAccountId(accountId: string | null | undefined): string {
  const id = (accountId ?? "").trim();
  return id ? `…${id.slice(-4)}` : "—";
}
