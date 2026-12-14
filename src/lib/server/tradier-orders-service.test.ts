import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// In-memory stand-in for the Supabase document store, with version checks.
const store = vi.hoisted(() => {
  class StoreError extends Error {}
  class StoreConflictError extends StoreError {}
  const docs = new Map<string, { text: string; version: number }>();
  return {
    docs,
    StoreError,
    StoreConflictError,
    async get(path: string) {
      const doc = docs.get(path);
      if (!doc) return null;
      return { statusCode: 200 as const, stream: new Response(doc.text).body!, blob: { pathname: path, etag: String(doc.version), size: doc.text.length } };
    },
    async put(path: string, body: string, options: { allowOverwrite?: boolean; ifMatch?: string }) {
      const existing = docs.get(path);
      if (options.ifMatch !== undefined && String(existing?.version) !== options.ifMatch) throw new StoreConflictError("changed");
      if (existing && !options.allowOverwrite) throw new StoreConflictError("exists");
      docs.set(path, { text: body, version: (existing?.version ?? 0) + 1 });
      return { pathname: path };
    },
  };
});

vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/object-store", () => ({
  StoreError: store.StoreError,
  StoreConflictError: store.StoreConflictError,
  isObjectStoreConfigured: () => true,
  get: store.get,
  put: store.put,
}));
vi.mock("@/lib/server/audit-store", () => ({ recordAudit: () => {} }));
vi.mock("@/lib/server/auth", () => ({ requireAdminPermission: async () => null }));

import type { AdminUser } from "../accounts";
import type { OptionTicket } from "../tradier-orders";
import { resetTradierBackoff } from "./tradier";
import { ledgerQuantities, readOrderLog } from "./tradier-order-log";
import { accountSnapshot, cancelOwnOrder, editOrder, submitTicket } from "./tradier-orders-service";

const ACCOUNT = "6YA12345678";
const CALL = "SPXW261211C06100000";
const admin = { id: "a1", username: "owner", name: "Owner", role: "master" } as AdminUser;

const ticket: OptionTicket = {
  kind: "option",
  optionSymbol: CALL,
  quantity: 2,
  entry: "limit",
  price: 3.4,
  referencePrice: 3.4,
  bracket: "none",
  takeProfit: null,
  stopLoss: null,
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const timeout = () => Object.assign(new Error("timed out"), { name: "TimeoutError" });

interface Fake {
  positions: unknown;
  positionsReply?: () => Response;
  orders: Record<string, unknown>[];
  onPlace: (form: URLSearchParams) => Response;
  orderById: (id: string) => Response;
  onCancel: (id: string) => Response;
}

describe("Trading orders service (Tradier mocked over HTTP)", () => {
  const fetchMock = vi.fn();
  const sent: { method: string; path: string; form: URLSearchParams | null }[] = [];
  let fake: Fake;

  const placements = () => sent.filter((c) => c.method === "POST" && c.path.endsWith("/orders") && c.form?.get("preview") !== "true");

  beforeEach(() => {
    store.docs.clear();
    sent.length = 0;
    resetTradierBackoff();
    vi.stubEnv("TRADIER_ACCESS_TOKEN", "token");
    vi.stubEnv("TRADIER_ACCOUNT_ID", ACCOUNT);
    vi.spyOn(console, "error").mockImplementation(() => {});
    fake = {
      positions: "null",
      orders: [],
      onPlace: () => json({ order: { id: 900, status: "ok" } }),
      orderById: () => json({ errors: { error: ["not found"] } }),
      onCancel: () => json({ order: { status: "ok" } }),
    };
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockReset();
    fetchMock.mockImplementation(async (url: string, init: RequestInit = {}) => {
      const u = new URL(url);
      const method = init.method ?? "GET";
      const form = typeof init.body === "string" ? new URLSearchParams(init.body) : null;
      sent.push({ method, path: u.pathname, form });
      const base = `/v1/accounts/${ACCOUNT}`;
      if (u.pathname === `${base}/positions`) return fake.positionsReply ? fake.positionsReply() : json({ positions: fake.positions });
      if (u.pathname === `${base}/balances`) return json({ balances: { margin: { option_buying_power: 5000 } } });
      if (u.pathname === `${base}/orders` && method === "GET") return json({ orders: fake.orders.length ? { order: fake.orders } : "null" });
      if (u.pathname === `${base}/orders` && method === "POST") {
        if (form?.get("preview") === "true") return json({ order: { status: "ok", cost: 680, commission: 0, fees: 0.52 } });
        return fake.onPlace(form!);
      }
      const byId = new RegExp(`^${base}/orders/(\\d+)$`).exec(u.pathname);
      if (byId && method === "GET") return fake.orderById(byId[1]);
      if (byId && method === "DELETE") return fake.onCancel(byId[1]);
      if (byId && method === "PUT") return json({ order: { status: "ok" } });
      if (u.pathname === "/v1/markets/quotes") return json({ quotes: { quote: { symbol: CALL, last: 4, bid: 3.9, ask: 4.1 } } });
      throw new Error(`Unexpected request ${method} ${url}`);
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("writes the intent first, sends once with an ext- tag, and records Tradier's order id", async () => {
    const result = await submitTicket("live", admin, ticket, { preview: false, acknowledgeForeign: false });
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ ok: true, mode: "placed", orderId: "900" });
    expect(placements()).toHaveLength(1);
    const tag = placements()[0].form!.get("tag")!;
    expect(tag).toMatch(/^ext-\d{8}-[a-z0-9]+$/);
    const { log } = await readOrderLog("live");
    expect(log.entries).toHaveLength(1);
    expect(log.entries[0]).toMatchObject({ tag, orderId: "900", status: "submitted", by: "owner" });
    expect(JSON.stringify(log)).not.toContain("token");
  });

  it("a lost placement reply is found by its tag instead of sending again", async () => {
    fake.onPlace = (form) => {
      fake.orders.push({ id: 777, status: "open", class: "option", option_symbol: CALL, side: "buy_to_open", quantity: 2, tag: form.get("tag") });
      throw timeout();
    };
    const result = await submitTicket("live", admin, ticket, { preview: false, acknowledgeForeign: false });
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ ok: true, mode: "placed", orderId: "777" });
    expect(placements()).toHaveLength(1);
    const { log } = await readOrderLog("live");
    expect(log.entries[0]).toMatchObject({ orderId: "777", status: "open" });
  });

  it("a rate-limited placement that did not land is reported as not placed, and not resent", async () => {
    fake.onPlace = () => new Response("", { status: 429 });
    const result = await submitTicket("live", admin, ticket, { preview: false, acknowledgeForeign: false });
    expect(result.status).toBe(429);
    expect(result.body).toMatchObject({ ok: false, kind: "rate-limit" });
    expect(placements()).toHaveLength(1);
    expect((await readOrderLog("live")).log.entries[0].status).toBe("not-placed");
  });

  it("while backing off after a rate limit, a new order is not sent at all (and says so)", async () => {
    fake.onPlace = () => new Response("", { status: 429 });
    await submitTicket("live", admin, ticket, { preview: false, acknowledgeForeign: false });
    const second = await submitTicket("live", admin, ticket, { preview: false, acknowledgeForeign: false });
    expect(second.status).toBe(429);
    if (!second.body.ok) expect(second.body.error).toMatch(/^Nothing was sent/);
    expect(placements()).toHaveLength(1);
    expect((await readOrderLog("live")).log.entries.map((e) => e.status)).toEqual(["not-placed", "not-placed"]);
  });

  it("a lost reply that is not found yet stays 'unknown' and says not to send again", async () => {
    fake.onPlace = () => {
      throw timeout();
    };
    const result = await submitTicket("live", admin, ticket, { preview: false, acknowledgeForeign: false });
    expect(result.status).toBe(504);
    expect(result.body).toMatchObject({ ok: false, kind: "unknown" });
    if (!result.body.ok) expect(result.body.error).toMatch(/Do not send it again/);
    expect((await readOrderLog("live")).log.entries[0].status).toBe("unknown");
  });

  it("sends nothing when the positions cannot be read (a failed read is not 'no positions')", async () => {
    fake.positionsReply = () => new Response("<html>502</html>", { status: 502 });
    const result = await submitTicket("live", admin, ticket, { preview: false, acknowledgeForeign: false });
    expect(result.body.ok).toBe(false);
    expect(sent.filter((c) => c.method === "POST")).toHaveLength(0);
    expect(store.docs.size).toBe(0);
  });

  it("an order on a contract the account already holds: shown in the preview, refused unless acknowledged", async () => {
    fake.positions = { position: { symbol: CALL, quantity: -3, cost_basis: -900 } };
    const preview = await submitTicket("live", admin, ticket, { preview: true, acknowledgeForeign: false });
    expect(preview.body).toMatchObject({ ok: true, mode: "preview", foreignBlocked: true, preview: { cost: 680 } });
    if (preview.body.ok && preview.body.mode === "preview") expect(preview.body.conflicts[0]).toMatchObject({ symbol: CALL, held: -3, reduces: true, foreign: true });
    expect(placements()).toHaveLength(0);

    const refused = await submitTicket("live", admin, ticket, { preview: false, acknowledgeForeign: false });
    expect(refused.status).toBe(409);
    expect(placements()).toHaveLength(0);

    const acknowledged = await submitTicket("live", admin, ticket, { preview: false, acknowledgeForeign: true });
    expect(acknowledged.status).toBe(200);
    expect(placements()).toHaveLength(1);
  });

  it("marks this page's orders and positions as its own, and others as not", async () => {
    await submitTicket("live", admin, ticket, { preview: false, acknowledgeForeign: false });
    const tag = placements()[0].form!.get("tag");
    fake.orders = [
      { id: 900, status: "filled", class: "option", option_symbol: CALL, side: "buy_to_open", quantity: 2, exec_quantity: 2, avg_fill_price: 3.4, tag },
      { id: 901, status: "filled", class: "option", option_symbol: "SPXW261211P06000000", side: "sell_to_open", quantity: 1, exec_quantity: 1, tag: "gw-strategy-1" },
    ];
    fake.positions = {
      position: [
        { symbol: CALL, quantity: 2, cost_basis: 680 },
        { symbol: "SPXW261211P06000000", quantity: -1, cost_basis: -150 },
      ],
    };
    const snapshot = await accountSnapshot("live", { withBalances: true });
    expect(snapshot.status).toBe(200);
    if (!snapshot.body.ok) throw new Error(snapshot.body.error);
    const { orders, positions, balances } = snapshot.body;
    expect(balances).toEqual({ ok: true, value: { accountType: null, optionBuyingPower: 5000, totalEquity: null } });
    if (!orders.ok || !positions.ok) throw new Error("parts failed");
    expect(orders.value.find((o) => o.order.id === "900")?.own).toBe(true);
    expect(orders.value.find((o) => o.order.id === "901")?.own).toBe(false);
    expect(positions.value.find((p) => p.symbol === CALL)).toMatchObject({ orderId: "900", own: true, closable: 2, pnl: 120 });
    expect(positions.value.find((p) => p.symbol !== CALL)).toMatchObject({ orderId: "901", own: false, closable: 0 });
  });

  it("a cancel that loses to a fill re-reads the order and says it filled", async () => {
    await submitTicket("live", admin, ticket, { preview: false, acknowledgeForeign: false });
    const tag = placements()[0].form!.get("tag");
    let status = "open";
    fake.orderById = () =>
      json({ order: { id: 900, status, class: "option", type: "limit", price: 3.4, option_symbol: CALL, side: "buy_to_open", quantity: 2, exec_quantity: status === "filled" ? 2 : 0, tag } });
    fake.onCancel = () => {
      status = "filled";
      fake.positions = { position: { symbol: CALL, quantity: 2, cost_basis: 680 } };
      return json({ order: { id: 900, status: "ok" } });
    };
    const result = await cancelOwnOrder("live", admin, "900");
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ ok: true, status: "filled" });
    if (result.body.ok) expect(result.body.message).toMatch(/filled before the cancel/);
    expect(ledgerQuantities((await readOrderLog("live")).log)[CALL]).toBe(2);
  });

  it("refuses to edit or cancel an order this page did not place", async () => {
    fake.orderById = () => json({ order: { id: 42, status: "open", class: "option", type: "limit", price: 1, option_symbol: CALL, side: "sell_to_open", quantity: 1, tag: "gw-strategy-1" } });
    expect((await editOrder("live", admin, "42", { price: 1.1, duration: "day" })).status).toBe(403);
    expect((await cancelOwnOrder("live", admin, "42")).status).toBe(403);
    expect(sent.filter((c) => c.method === "PUT" || c.method === "DELETE")).toHaveLength(0);
  });

  it("refuses an edit that repeats the current values", async () => {
    await submitTicket("live", admin, ticket, { preview: false, acknowledgeForeign: false });
    const tag = placements()[0].form!.get("tag");
    fake.orderById = () => json({ order: { id: 900, status: "open", class: "option", type: "limit", price: 3.4, duration: "day", option_symbol: CALL, side: "buy_to_open", quantity: 2, tag } });
    const same = await editOrder("live", admin, "900", { price: 3.4, duration: "day" });
    expect(same.status).toBe(400);
    const changed = await editOrder("live", admin, "900", { price: 3.2, duration: "day" });
    expect(changed.status).toBe(200);
    const put = sent.find((c) => c.method === "PUT");
    expect(put?.form?.toString()).toBe("type=limit&duration=day&price=3.20");
  });
});
