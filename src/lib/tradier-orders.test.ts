import { describe, expect, it } from "vitest";
import {
  bracketEconomics,
  bracketPrices,
  buildModifyParams,
  buildOrderParams,
  contractLabel,
  defaultShortStrike,
  describeTicket,
  editBlockedReason,
  editProblems,
  findHeldConflicts,
  makeTag,
  maskAccountId,
  midPrice,
  multilegNetFill,
  occSymbol,
  ownedPart,
  parseOcc,
  pickLongStrike,
  positionOwnership,
  spreadCredits,
  spreadEconomics,
  spreadProblems,
  ticketProblems,
  underlyingForRoot,
  unrealizedPnl,
  type BrokerOrder,
  type OptionTicket,
  type StockTicket,
} from "./tradier-orders";

const TAG = "ext-20261210-0001";
const CALL = "SPXW261211C06100000";

const option = (patch: Partial<OptionTicket> = {}): OptionTicket => ({
  kind: "option",
  optionSymbol: CALL,
  quantity: 2,
  entry: "limit",
  price: 3.4,
  referencePrice: 3.4,
  bracket: "none",
  takeProfit: null,
  stopLoss: null,
  ...patch,
});

const stock = (patch: Partial<StockTicket> = {}): StockTicket => ({
  kind: "stock",
  symbol: "AAPL",
  side: "buy",
  quantity: 10,
  entry: "limit",
  price: 190,
  referencePrice: 190,
  bracket: "none",
  takeProfit: null,
  stopLoss: null,
  ...patch,
});

describe("order payloads (golden cases from the reference app, plus the ext- tag)", () => {
  it("single option, buy to open, limit", () => {
    expect(buildOrderParams(option(), TAG)).toEqual({
      class: "option",
      symbol: "SPX",
      option_symbol: CALL,
      side: "buy_to_open",
      quantity: "2",
      type: "limit",
      price: "3.40",
      duration: "day",
      tag: TAG,
    });
  });

  it("single option at market sends no price", () => {
    const params = buildOrderParams(option({ entry: "market", price: null }), TAG);
    expect(params.type).toBe("market");
    expect(params).not.toHaveProperty("price");
    expect(params.tag).toBe(TAG);
  });

  it("option OTO: entry + limit take-profit", () => {
    expect(buildOrderParams(option({ bracket: "oto", takeProfit: 5.1 }), TAG)).toEqual({
      class: "oto",
      duration: "day",
      "option_symbol[0]": CALL,
      "side[0]": "buy_to_open",
      "quantity[0]": "2",
      "type[0]": "limit",
      "price[0]": "3.40",
      "option_symbol[1]": CALL,
      "side[1]": "sell_to_close",
      "quantity[1]": "2",
      "type[1]": "limit",
      "price[1]": "5.10",
      tag: TAG,
    });
  });

  it("option OTOCO: entry + take-profit + stop", () => {
    expect(buildOrderParams(option({ bracket: "otoco", takeProfit: 5.1, stopLoss: 1.7 }), TAG)).toEqual({
      class: "otoco",
      duration: "day",
      "option_symbol[0]": CALL,
      "side[0]": "buy_to_open",
      "quantity[0]": "2",
      "type[0]": "limit",
      "price[0]": "3.40",
      "option_symbol[1]": CALL,
      "side[1]": "sell_to_close",
      "quantity[1]": "2",
      "type[1]": "limit",
      "price[1]": "5.10",
      "option_symbol[2]": CALL,
      "side[2]": "sell_to_close",
      "quantity[2]": "2",
      "type[2]": "stop",
      "stop[2]": "1.70",
      tag: TAG,
    });
  });

  it("OTOCO with a market entry: no price[0], TP / SL still from the reference price", () => {
    const params = buildOrderParams(option({ entry: "market", price: null, referencePrice: 3.4, bracket: "otoco", takeProfit: 5.1, stopLoss: 1.7 }), TAG);
    expect(params["type[0]"]).toBe("market");
    expect(params).not.toHaveProperty("price[0]");
    expect(params["price[1]"]).toBe("5.10");
    expect(params["stop[2]"]).toBe("1.70");
  });

  it("credit spread: one multileg ticket for a net credit (and at market: type=market, no price)", () => {
    const ticket = { kind: "spread" as const, shortSymbol: "SPXW261211P06000000", longSymbol: "SPXW261211P05995000", quantity: 1, entry: "limit" as const, credit: 1.25 };
    expect(buildOrderParams(ticket, TAG)).toEqual({
      class: "multileg",
      symbol: "SPX",
      type: "credit",
      price: "1.25",
      duration: "day",
      "option_symbol[0]": "SPXW261211P06000000",
      "side[0]": "sell_to_open",
      "quantity[0]": "1",
      "option_symbol[1]": "SPXW261211P05995000",
      "side[1]": "buy_to_open",
      "quantity[1]": "1",
      tag: TAG,
    });
    const market = buildOrderParams({ ...ticket, entry: "market", credit: null }, TAG);
    expect(market.type).toBe("market");
    expect(market).not.toHaveProperty("price");
  });

  it("stock, limit", () => {
    expect(buildOrderParams(stock(), TAG)).toEqual({
      class: "equity",
      symbol: "AAPL",
      side: "buy",
      quantity: "10",
      type: "limit",
      price: "190.00",
      duration: "day",
      tag: TAG,
    });
  });

  it("stock OTOCO", () => {
    expect(buildOrderParams(stock({ bracket: "otoco", takeProfit: 199.5, stopLoss: 180.5 }), TAG)).toEqual({
      class: "otoco",
      duration: "day",
      "symbol[0]": "AAPL",
      "side[0]": "buy",
      "quantity[0]": "10",
      "type[0]": "limit",
      "price[0]": "190.00",
      "symbol[1]": "AAPL",
      "side[1]": "sell",
      "quantity[1]": "10",
      "type[1]": "limit",
      "price[1]": "199.50",
      "symbol[2]": "AAPL",
      "side[2]": "sell",
      "quantity[2]": "10",
      "type[2]": "stop",
      "stop[2]": "180.50",
      tag: TAG,
    });
  });

  it("close a position at market: sell_to_close a long option, buy_to_close a short one, sell long stock", () => {
    expect(buildOrderParams({ kind: "close", symbol: CALL, quantity: 3 }, TAG)).toEqual({
      class: "option",
      symbol: "SPX",
      option_symbol: CALL,
      side: "sell_to_close",
      quantity: "3",
      type: "market",
      duration: "day",
      tag: TAG,
    });
    expect(buildOrderParams({ kind: "close", symbol: CALL, quantity: -2 }, TAG)).toMatchObject({ side: "buy_to_close", quantity: "2" });
    expect(buildOrderParams({ kind: "close", symbol: "AAPL", quantity: 10 }, TAG)).toEqual({
      class: "equity",
      symbol: "AAPL",
      side: "sell",
      quantity: "10",
      type: "market",
      duration: "day",
      tag: TAG,
    });
  });

  it("refuses to close a short stock position", () => {
    expect(ticketProblems({ kind: "close", symbol: "AAPL", quantity: -10 })).toEqual(["A short stock position is not closed from this page."]);
    expect(() => buildOrderParams({ kind: "close", symbol: "AAPL", quantity: -10 }, TAG)).toThrow();
  });

  it("sends an index option under its underlying root: SPXW -> SPX, NDXP -> NDX, RUTW -> RUT", () => {
    expect(underlyingForRoot("SPXW")).toBe("SPX");
    expect(underlyingForRoot("NDXP")).toBe("NDX");
    expect(underlyingForRoot("RUTW")).toBe("RUT");
    expect(underlyingForRoot("SPY")).toBe("SPY");
    expect(underlyingForRoot("AAPL1")).toBe("AAPL");
    expect(buildOrderParams(option({ optionSymbol: "NDXP261211C21000000" }), TAG).symbol).toBe("NDX");
    expect(buildOrderParams(option({ optionSymbol: "RUTW261211P02400000" }), TAG).symbol).toBe("RUT");
  });

  it("never builds a payload without an ext- tag, or from an invalid ticket", () => {
    expect(() => buildOrderParams(option(), "gw-123")).toThrow(/ext- tag/);
    expect(() => buildOrderParams(option(), "ext-bad tag")).toThrow();
    expect(() => buildOrderParams(option({ quantity: 0 }), TAG)).toThrow();
    expect(() => buildOrderParams(option({ price: 0 }), TAG)).toThrow();
    expect(() => buildOrderParams({ ...option(), bracket: "weird" } as unknown as OptionTicket, TAG)).toThrow();
  });

  it("makes tags of letters, digits and dashes starting with ext-", () => {
    expect(makeTag("2026-12-10", "A1b2_C3!")).toBe("ext-20261210-a1b2c3");
  });
});

describe("validation", () => {
  it("quantity must be a positive whole number; limit price > 0", () => {
    expect(ticketProblems(option({ quantity: 1.5 }))).toContain("The quantity must be a whole number above 0.");
    expect(ticketProblems(option({ quantity: -1 }))).toContain("The quantity must be a whole number above 0.");
    expect(ticketProblems(option({ price: null }))).toContain("A limit order needs a price above 0.");
    expect(ticketProblems(option({ price: 3.405 }))).toContain("The price can have at most 2 decimals.");
  });

  it("a bought position's stop is above 0 and below the entry, the take-profit above it", () => {
    expect(ticketProblems(option({ bracket: "otoco", takeProfit: 3.0, stopLoss: 1.7 }))).toContain("The take-profit must be above the entry price.");
    expect(ticketProblems(option({ bracket: "otoco", takeProfit: 5.1, stopLoss: 3.5 }))).toContain("The stop-loss must be below the entry price.");
    expect(ticketProblems(option({ bracket: "otoco", takeProfit: 5.1, stopLoss: 0 }))).toContain("The stop-loss must be at least 0.01.");
    expect(ticketProblems(option({ bracket: "otoco", takeProfit: 5.1, stopLoss: 1.7 }))).toEqual([]);
  });

  it("a stock bracket always buys first", () => {
    expect(ticketProblems(stock({ side: "sell", bracket: "oto", takeProfit: 199.5 }))).toContain("A bracket (OTO / OTOCO) always buys first.");
  });
});

describe("option symbols and prices", () => {
  it("builds and parses OCC symbols", () => {
    expect(occSymbol("SPXW", "2026-12-11", "call", 6100)).toBe(CALL);
    expect(occSymbol("SPY", "2026-12-18", "put", 512.5)).toBe("SPY261218P00512500");
    expect(parseOcc(CALL)).toEqual({ root: "SPXW", expiration: "2026-12-11", right: "call", strike: 6100 });
    expect(parseOcc("AAPL")).toBeNull();
    expect(contractLabel(CALL)).toBe("SPXW 2026-12-11 6100 C");
  });

  it("mid-price rule: (bid + ask) / 2 with a real ask (bid 0 counts), else last, else nothing", () => {
    expect(midPrice({ bid: 3.3, ask: 3.5, last: 9 })).toBeCloseTo(3.4);
    expect(midPrice({ bid: 0, ask: 0.1, last: 9 })).toBeCloseTo(0.05);
    expect(midPrice({ bid: 0, ask: 0, last: 2.5 })).toBe(2.5);
    expect(midPrice({ bid: null, ask: null, last: 0 })).toBeNull();
  });

  it("masks the account id to its last four characters", () => {
    expect(maskAccountId("6YA12345678")).toBe("…5678");
    expect(maskAccountId("")).toBe("—");
  });
});

describe("credit spread math", () => {
  const short = { bid: 2.0, ask: 2.2 };
  const long = { bid: 0.8, ask: 0.95 };

  it("credit three ways: natural, mid, far (cents)", () => {
    expect(spreadCredits(short, long)).toEqual({ natural: 1.05, mid: 1.23, far: 1.4 });
  });

  it("max profit, max loss, break-even, return on risk", () => {
    expect(spreadEconomics({ shortStrike: 6000, longStrike: 5995, right: "put", credit: 1.25, quantity: 2 })).toEqual({
      width: 5,
      maxProfit: 250,
      maxLoss: 750,
      breakEven: 5998.75,
      returnOnRisk: 1.25 / 3.75,
    });
    expect(spreadEconomics({ shortStrike: 6100, longStrike: 6105, right: "call", credit: 1, quantity: 1 }).breakEven).toBe(6101);
  });

  const strikes = [5980, 5985, 5990, 6000, 6010, 6020, 6030];

  it("default short: nearest out-of-the-money strike to spot", () => {
    expect(defaultShortStrike(strikes, 6004, "call")).toBe(6010);
    expect(defaultShortStrike(strikes, 6004, "put")).toBe(6000);
    expect(defaultShortStrike(strikes, 6010, "call")).toBe(6010);
  });

  it("long strike: exact if listed, else nearest beyond, else the farthest", () => {
    expect(pickLongStrike(strikes, 6000, 10, "call")).toBe(6010);
    expect(pickLongStrike(strikes, 6000, 5, "call")).toBe(6010);
    expect(pickLongStrike(strikes, 6000, 50, "call")).toBe(6030);
    expect(pickLongStrike(strikes, 6000, 10, "put")).toBe(5990);
    expect(pickLongStrike(strikes, 6000, 12, "put")).toBe(5985);
    expect(pickLongStrike(strikes, 6000, 100, "put")).toBe(5980);
    expect(pickLongStrike(strikes, 6030, 5, "call")).toBeNull();
  });

  it("refuses: no strikes, long not further OTM, missing / zero credit, credit >= width", () => {
    expect(spreadProblems({ shortStrike: null, longStrike: 5995, right: "put", entry: "limit", credit: 1 })).toEqual(["Pick both the short and the long strike."]);
    expect(spreadProblems({ shortStrike: 6000, longStrike: 6005, right: "put", entry: "limit", credit: 1 })).toContain(
      "The long strike must be further out of the money than the short strike.",
    );
    expect(spreadProblems({ shortStrike: 6000, longStrike: 5995, right: "put", entry: "limit", credit: null })).toContain("Enter a limit credit above 0.");
    expect(spreadProblems({ shortStrike: 6000, longStrike: 5995, right: "put", entry: "limit", credit: 0 })).toContain("Enter a limit credit above 0.");
    expect(spreadProblems({ shortStrike: 6000, longStrike: 5995, right: "put", entry: "limit", credit: 5 })).toContain("The credit must be less than the spread's width.");
    expect(spreadProblems({ shortStrike: 6000, longStrike: 5995, right: "put", entry: "market", credit: null })).toEqual([]);
  });
});

describe("brackets", () => {
  it("defaults are a percent of the entry; an exact price wins; the stop never goes below 0.01", () => {
    expect(bracketPrices({ entry: 3.4, takeProfitPercent: 50, stopLossPercent: 50 })).toEqual({ takeProfit: 5.1, stopLoss: 1.7 });
    expect(bracketPrices({ entry: 3.4, takeProfitPercent: 50, stopLossPercent: 50, takeProfitPrice: 6, stopLossPrice: 2 })).toEqual({ takeProfit: 6, stopLoss: 2 });
    expect(bracketPrices({ entry: 0.02, takeProfitPercent: 50, stopLossPercent: 100 }).stopLoss).toBe(0.01);
  });

  it("economics: entry cost, profit at TP, loss at SL, reward:risk", () => {
    expect(bracketEconomics({ entry: 3.4, takeProfit: 5.1, stopLoss: 1.7, quantity: 2, multiplier: 100 })).toEqual({
      cost: 680,
      profitAtTp: 340,
      lossAtSl: 340,
      rewardRisk: 1,
    });
  });

  it("the confirmation spells the order out", () => {
    expect(describeTicket(option({ bracket: "otoco", takeProfit: 5.1, stopLoss: 1.7 }))).toBe(
      "Send a real LIMIT order to your LIVE account: buy 2 x SPXW 2026-12-11 6100 C at $3.40 (TP $5.10, SL $1.70)?",
    );
  });
});

describe("positions: P/L and ownership", () => {
  it("unrealised P/L = sign(qty) x last x |qty| x multiplier - cost_basis", () => {
    expect(unrealizedPnl({ quantity: 2, last: 4, costBasis: 680, multiplier: 100 })).toBe(120);
    expect(unrealizedPnl({ quantity: -1, last: 1.5, costBasis: -200, multiplier: 100 })).toBe(50);
    expect(unrealizedPnl({ quantity: 10, last: 195, costBasis: 1900, multiplier: 1 })).toBe(50);
    expect(unrealizedPnl({ quantity: 10, last: null, costBasis: 1900, multiplier: 1 })).toBeNull();
  });

  it("own / partly own / other", () => {
    expect(positionOwnership(2, 2)).toBe("own");
    expect(positionOwnership(5, 2)).toBe("mixed");
    expect(positionOwnership(5, 0)).toBe("other");
    expect(positionOwnership(-3, 2)).toBe("other");
    expect(ownedPart(2, 5)).toBe(2);
    expect(ownedPart(-3, -1)).toBe(-1);
  });

  it("flags an order on a contract already held, and whether it cuts into a position this page did not open", () => {
    const positions = [{ symbol: CALL, quantity: -3, costBasis: -900, dateAcquired: null }];
    const [conflict] = findHeldConflicts([{ symbol: CALL, side: "buy_to_open", quantity: 2 }], positions, {});
    expect(conflict).toMatchObject({ held: -3, own: 0, reduces: true, foreign: true });
    const [own] = findHeldConflicts([{ symbol: CALL, side: "buy_to_close", quantity: 2 }], positions, { [CALL]: -2 });
    expect(own).toMatchObject({ own: -2, reduces: true, foreign: false });
    const [adds] = findHeldConflicts([{ symbol: CALL, side: "sell_to_open", quantity: 1 }], positions, {});
    expect(adds).toMatchObject({ reduces: false, foreign: false });
    expect(findHeldConflicts([{ symbol: "AAPL", side: "buy", quantity: 1 }], positions, {})).toEqual([]);
  });
});

describe("orders: net fill and edits", () => {
  const leg = (side: string, avg: number): BrokerOrder => ({
    id: "1",
    status: "filled",
    class: "option",
    symbol: "SPX",
    optionSymbol: CALL,
    side,
    quantity: 1,
    type: "limit",
    price: null,
    stop: null,
    duration: "day",
    avgFillPrice: avg,
    execQuantity: 1,
    createDate: null,
    transactionDate: null,
    tag: null,
    reason: null,
    strategy: null,
    legs: [],
  });

  it("recomputes a multileg net fill from the legs (sells +, buys -) as a magnitude", () => {
    expect(multilegNetFill({ quantity: 1, legs: [leg("sell_to_open", 2.1), leg("buy_to_open", 0.85)] })).toBe(1.25);
  });

  const working = { ...leg("buy_to_open", 0), status: "open", type: "limit", price: 3.4, duration: "day" };

  it("edits only a single-leg limit or stop order, never to the same values", () => {
    expect(editBlockedReason(working)).toBeNull();
    expect(editBlockedReason({ ...working, class: "otoco", legs: [leg("buy_to_open", 0)] })).toMatch(/cancel it and place it again/);
    expect(editBlockedReason({ ...working, type: "market" })).toMatch(/limit or stop/);
    expect(editProblems(working, { price: 3.4, duration: "day" })).toEqual(["That is the same as the current order: nothing to change."]);
    expect(editProblems(working, { price: 3.4, duration: "gtc" })).toEqual([]);
    expect(buildModifyParams(working, { price: 3.2, duration: "day" })).toEqual({ type: "limit", duration: "day", price: "3.20" });
    expect(buildModifyParams({ ...working, type: "stop" }, { price: 1.5, duration: "gtc" })).toEqual({ type: "stop", duration: "gtc", stop: "1.50" });
  });
});
