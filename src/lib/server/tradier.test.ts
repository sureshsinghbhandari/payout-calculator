import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { getPositions, listOrders, placeOrder, resetTradierBackoff } from "./tradier";

const ACCOUNT = "6YA12345678";
const TOKEN = "test-token-abc";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("Tradier client", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("TRADIER_ACCESS_TOKEN", TOKEN);
    vi.stubEnv("TRADIER_ACCOUNT_ID", ACCOUNT);
    fetchMock.mockReset();
    resetTradierBackoff();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("calls the live API with the token only in the Authorization header, never in the URL", async () => {
    fetchMock.mockResolvedValue(json({ positions: "null" }));
    await getPositions("live");
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`https://api.tradier.com/v1/accounts/${ACCOUNT}/positions`);
    expect(url).not.toContain(TOKEN);
    expect(init.headers).toMatchObject({ Authorization: `Bearer ${TOKEN}`, Accept: "application/json" });
  });

  it("treats HTTP 200 with errors as a refusal, with Tradier's text and the account id masked", async () => {
    fetchMock.mockResolvedValue(json({ errors: { error: [`Account ${ACCOUNT} has insufficient buying power.`] } }));
    const result = await placeOrder("live", { class: "equity", symbol: "AAPL", side: "buy", quantity: "1", type: "market", duration: "day", tag: "ext-1" });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.kind).toBe("refused");
    expect(result.error).toContain("insufficient buying power");
    expect(result.error).not.toContain(ACCOUNT);
    expect(result.error).toContain("…5678");
  });

  it("sends orders form-encoded", async () => {
    fetchMock.mockResolvedValue(json({ order: { id: 123, status: "ok" } }));
    const result = await placeOrder("live", { class: "option", "option_symbol[0]": "SPXW261211C06100000", tag: "ext-1" });
    expect(result).toEqual({ ok: true, value: { id: "123", status: "ok" } });
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/x-www-form-urlencoded");
    expect(init.body).toBe("class=option&option_symbol%5B0%5D=SPXW261211C06100000&tag=ext-1");
  });

  it("backs off after a 429 instead of asking again straight away", async () => {
    fetchMock.mockResolvedValue(new Response("", { status: 429 }));
    const first = await getPositions("live");
    expect(first.ok).toBe(false);
    if (!first.ok) expect(first.kind).toBe("rate-limit");
    const second = await getPositions("live");
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.kind).toBe("rate-limit");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("reads a plain-text 400 'Quota Violation' as a rate limit", async () => {
    fetchMock.mockResolvedValue(new Response("Quota Violation: too many requests", { status: 400 }));
    const result = await getPositions("live");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.kind).toBe("rate-limit");
  });

  it("a flat account ('null') is empty; a single position is an array; a failed read is never empty", async () => {
    fetchMock.mockResolvedValueOnce(json({ positions: "null" }));
    expect(await getPositions("live")).toEqual({ ok: true, value: [] });

    fetchMock.mockResolvedValueOnce(json({ positions: { position: { symbol: "AAPL", quantity: 10, cost_basis: 1900, date_acquired: "2026-12-01" } } }));
    expect(await getPositions("live")).toEqual({ ok: true, value: [{ symbol: "AAPL", quantity: 10, costBasis: 1900, dateAcquired: "2026-12-01" }] });

    fetchMock.mockResolvedValueOnce(json({ something: "else" }));
    expect((await getPositions("live")).ok).toBe(false);

    fetchMock.mockResolvedValueOnce(new Response("<html>Bad gateway</html>", { status: 502 }));
    expect((await getPositions("live")).ok).toBe(false);

    fetchMock.mockRejectedValueOnce(Object.assign(new Error("timed out"), { name: "TimeoutError" }));
    const timedOut = await getPositions("live");
    expect(timedOut.ok).toBe(false);
    if (!timedOut.ok) expect(timedOut.kind).toBe("timeout");
  });

  it("normalises a single order (and its legs) and reads the order list in pages until a short page", async () => {
    const order = (id: number) => ({ id, status: "filled", class: "option", side: "buy_to_open", quantity: 1, tag: `ext-${id}` });
    const fullPage = Array.from({ length: 1000 }, (_, i) => order(i + 1));
    fetchMock.mockResolvedValueOnce(json({ orders: { order: fullPage } }));
    fetchMock.mockResolvedValueOnce(json({ orders: { order: { ...order(1001), class: "multileg", leg: { id: 5, side: "sell_to_open", option_symbol: "SPXW261211P06000000" } } } }));

    const result = await listOrders("live");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toHaveLength(1001);
    expect(result.value[1000].legs).toHaveLength(1);
    expect(result.value[1000].legs[0].optionSymbol).toBe("SPXW261211P06000000");
    const urls = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(urls[0]).toContain("includeTags=true");
    expect(urls[0]).toContain("page=1");
    expect(urls[1]).toContain("page=2");
  });

  it("an empty order list is 'null'; a failed page fails the whole read", async () => {
    fetchMock.mockResolvedValueOnce(json({ orders: "null" }));
    expect(await listOrders("live")).toEqual({ ok: true, value: [] });
    fetchMock.mockResolvedValueOnce(new Response("oops", { status: 500 }));
    expect((await listOrders("live")).ok).toBe(false);
  });
});
