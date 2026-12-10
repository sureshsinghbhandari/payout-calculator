"use client";

import { useId, useRef, useState } from "react";
import { todayEastern } from "@/lib/time";
import type { ChainOption, OptionRight, Ticket } from "@/lib/tradier-orders";
import type { AccountResponse, AttemptRow, Balances, ChainResponse, MarketResponse, OrderRow, PositionRow, QuotesResponse } from "@/lib/tradier-orders-api";
import { OpenPositions, PendingOrders, TodaysOrders } from "./AccountTables";
import { CancelDialog, EditDialog, SubmitDialog } from "./Dialogs";
import { OptionsView } from "./OptionsView";
import { StocksView } from "./StocksView";
import { callApi, card, clock, dollars, input, label, price, smallButton, toggle, useChoices, usePoll, type PollOutcome } from "./client";

/** The account parts as the page shows them: each the last good read, with the error of the latest read when it failed (stale). */
interface AccountView {
  at: string;
  positions: PositionRow[] | null;
  positionsError: string | null;
  quotesError: string | null;
  orders: OrderRow[] | null;
  ordersError: string | null;
  attempts: AttemptRow[];
  balances: Balances | null;
  balancesError: string | null;
  logError: string | null;
}

type DialogState =
  | null
  | { type: "submit"; ticket: Ticket; key: number }
  | { type: "edit"; row: OrderRow }
  | { type: "cancel"; row: OrderRow };

function outcome<T extends { ok: true }>(result: T | { ok: false; error: string; retryAfterMs?: number }): PollOutcome<T> {
  return result.ok ? { ok: true, value: result } : { ok: false, error: result.error, retryAfterMs: result.retryAfterMs ?? null };
}

function daysUntil(date: string): number {
  return Math.round((Date.parse(`${date}T12:00:00Z`) - Date.parse(`${todayEastern()}T12:00:00Z`)) / 86_400_000);
}

/**
 * The Trading orders page: places, watches, edits and cancels stock and
 * option orders on the one LIVE Tradier account ("Tradier_Suresh Live"),
 * through this app's own server routes. Polls only while the tab is visible
 * (chain / quote every 5 s, positions and orders every 10 s, balances every
 * 30 s), one request at a time per kind, backing off on rate limits.
 */
export function OrdersPage({ account }: { account: { label: string; masked: string } }) {
  const [choices, update] = useChoices();
  const { view, symbols, symbol, right, ticket: ticketMode } = choices;
  const [dialog, setDialog] = useState<DialogState>(null);
  const [newSymbol, setNewSymbol] = useState("");
  const ids = { symbol: useId(), add: useId(), expiration: useId() };

  // ---- market data
  const market = usePoll<MarketResponse>(
    view === "options" ? `market:${symbol}` : null,
    async () => outcome<MarketResponse>(await callApi<MarketResponse>(`/market?symbol=${encodeURIComponent(symbol)}`)),
    5 * 60_000,
  );
  const expirations = market.data?.expirations ?? [];
  const expiration = choices.expiration && expirations.includes(choices.expiration) ? choices.expiration : (expirations[0] ?? null);

  const chain = usePoll<ChainResponse>(
    view === "options" && expiration ? `chain:${symbol}:${expiration}` : null,
    async () => outcome<ChainResponse>(await callApi<ChainResponse>(`/chain?symbol=${encodeURIComponent(symbol)}&expiration=${expiration}`)),
    5_000,
  );
  const stockQuote = usePoll<QuotesResponse>(
    view === "stocks" ? `quote:${symbol}` : null,
    async () => outcome<QuotesResponse>(await callApi<QuotesResponse>(`/quotes?symbols=${encodeURIComponent(symbol)}`)),
    5_000,
  );
  const spot = chain.data?.quote?.last ?? market.data?.quote?.last ?? null;

  // ---- account (positions, orders; balances every third read)
  const reads = useRef(0);
  const lastView = useRef<AccountView | null>(null);
  const accountPoll = usePoll<AccountView>(
    "account",
    async () => {
      const withBalances = reads.current++ % 3 === 0;
      const result = await callApi<AccountResponse>(`/account${withBalances ? "?balances=1" : ""}`);
      if (!result.ok) return { ok: false, error: result.error, retryAfterMs: result.retryAfterMs ?? null };
      const prev = lastView.current;
      const next: AccountView = {
        at: result.at,
        positions: result.positions.ok ? result.positions.value : (prev?.positions ?? null),
        positionsError: result.positions.ok ? null : result.positions.error,
        quotesError: result.quotesError,
        orders: result.orders.ok ? result.orders.value : (prev?.orders ?? null),
        ordersError: result.orders.ok ? null : result.orders.error,
        attempts: result.attempts,
        balances: result.balances === null ? (prev?.balances ?? null) : result.balances.ok ? result.balances.value : (prev?.balances ?? null),
        balancesError: result.balances === null ? (prev?.balancesError ?? null) : result.balances.ok ? null : result.balances.error,
        logError: result.logError,
      };
      lastView.current = next;
      return { ok: true, value: next, retryAfterMs: result.retryAfterMs };
    },
    10_000,
  );
  const acct = accountPoll.data;
  const wholeError = accountPoll.error;

  const refreshChain = async (): Promise<ChainOption[] | null> => (await chain.refresh())?.options ?? null;
  const submit = (ticket: Ticket) => setDialog({ type: "submit", ticket, key: Date.now() });
  const afterAction = () => void accountPoll.refresh();

  const addSymbol = () => {
    const s = newSymbol.trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9./-]{0,9}$/.test(s)) return;
    update({ symbols: symbols.includes(s) ? symbols : [...symbols, s].slice(0, 30), symbol: s, expiration: null });
    setNewSymbol("");
  };
  const removeSymbol = () => {
    if (symbols.length <= 1) return;
    const rest = symbols.filter((s) => s !== symbol);
    update({ symbols: rest, symbol: rest[0], expiration: null });
  };

  const tables = {
    today: (
      <TodaysOrders
        orders={acct?.orders ?? null}
        attempts={acct?.attempts ?? []}
        error={wholeError ?? acct?.ordersError ?? null}
        logError={acct?.logError ?? null}
      />
    ),
  };

  return (
    <div className="space-y-4">
      {/* Header: the account, the LIVE marker and the option buying power. */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Trading orders</h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-slate-700">
            <span className="font-semibold">{account.label}</span>
            <span className="rounded-full border border-red-300 bg-red-100 px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-red-800">Live · real money</span>
            <span className="text-slate-500">Account {account.masked}</span>
          </p>
        </div>
        <div className="text-right">
          <p className={label}>Option buying power</p>
          <p className="text-xl font-semibold tabular-nums text-slate-900">{dollars(acct?.balances?.optionBuyingPower ?? null)}</p>
          {acct?.balancesError && <p className="text-xs text-amber-700">{acct.balancesError}</p>}
          <p className="text-xs text-slate-500">Updated {acct ? clock(acct.at) : "—"} ET</p>
        </div>
      </div>

      <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900">
        This account also runs automated strategies. Orders from this page carry an <code className="font-mono">ext-</code> tag; Edit, Cancel and Close work
        only on this page&apos;s own orders and positions. Nothing here acts by itself, and every order is confirmed first.
      </p>
      {wholeError && (
        <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-800">
          {wholeError}
          {acct ? " The account figures below are from the last good read (stale)." : ""}
        </p>
      )}

      {/* Market bar */}
      <div className={`${card} flex flex-wrap items-end gap-3`}>
        <div>
          <label htmlFor={ids.symbol} className={label}>
            Symbol
          </label>
          <div className="mt-1 flex items-center gap-1">
            <select id={ids.symbol} className={`${input} w-28`} value={symbol} onChange={(e) => update({ symbol: e.target.value, expiration: null })}>
              {symbols.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            <button type="button" className={smallButton} aria-label={`Remove ${symbol} from the list`} disabled={symbols.length <= 1} onClick={removeSymbol}>
              ×
            </button>
          </div>
        </div>
        <form
          className="flex items-end gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            addSymbol();
          }}
        >
          <div>
            <label htmlFor={ids.add} className={label}>
              Add a symbol
            </label>
            <input id={ids.add} className={`${input} mt-1 w-24 uppercase`} value={newSymbol} maxLength={10} onChange={(e) => setNewSymbol(e.target.value)} placeholder="AAPL" />
          </div>
          <button type="submit" className={smallButton}>
            Add
          </button>
        </form>
        <div>
          <span className={label}>View</span>
          <div className="mt-1 flex gap-1.5" role="group" aria-label="View">
            <button type="button" className={toggle(view === "options")} aria-pressed={view === "options"} onClick={() => update({ view: "options" })}>
              Options
            </button>
            <button type="button" className={toggle(view === "stocks")} aria-pressed={view === "stocks"} onClick={() => update({ view: "stocks" })}>
              Stocks
            </button>
          </div>
        </div>
        {view === "options" && (
          <>
            <div>
              <label htmlFor={ids.expiration} className={label}>
                Expiration
              </label>
              <select
                id={ids.expiration}
                className={`${input} mt-1 w-44`}
                value={expiration ?? ""}
                disabled={expirations.length === 0}
                onChange={(e) => update({ expiration: e.target.value })}
              >
                {expirations.length === 0 && <option value="">{market.loading ? "Loading…" : "None"}</option>}
                {expirations.map((date) => (
                  <option key={date} value={date}>
                    {date} ({daysUntil(date)}d)
                  </option>
                ))}
              </select>
            </div>
            <div>
              <span className={label}>Side</span>
              <div className="mt-1 flex gap-1.5" role="group" aria-label="Calls or puts">
                <button type="button" className={toggle(right === "call")} aria-pressed={right === "call"} onClick={() => update({ right: "call" })}>
                  Calls
                </button>
                <button type="button" className={toggle(right === "put")} aria-pressed={right === "put"} onClick={() => update({ right: "put" })}>
                  Puts
                </button>
              </div>
            </div>
            <div>
              <span className={label}>Spot</span>
              <p className="mt-1 text-lg font-semibold tabular-nums text-slate-900">{price(spot)}</p>
            </div>
          </>
        )}
        {market.error && view === "options" && (
          <p role="alert" className="w-full text-sm text-amber-800">
            {market.error}
          </p>
        )}
      </div>

      {view === "options" ? (
        <OptionsView
          chain={chain.data?.options ?? null}
          chainError={chain.error}
          chainLoading={chain.loading}
          spot={spot}
          expiration={expiration}
          right={right}
          onRightChange={(r: OptionRight) => update({ right: r })}
          ticketMode={ticketMode}
          onTicketModeChange={(mode) => update({ ticket: mode })}
          onRefreshChain={refreshChain}
          onSubmit={submit}
          belowTicket={tables.today}
        />
      ) : (
        <StocksView
          symbol={symbol}
          quote={stockQuote.data?.quotes.find((q) => q.symbol === symbol) ?? null}
          quoteError={stockQuote.error}
          quoteLoading={stockQuote.loading}
          onSubmit={submit}
          belowTicket={tables.today}
        />
      )}

      <OpenPositions
        positions={acct?.positions ?? null}
        error={wholeError ?? acct?.positionsError ?? null}
        quotesError={acct?.quotesError ?? null}
        onClose={(row) => submit({ kind: "close", symbol: row.symbol, quantity: row.ownership === "own" ? row.quantity : row.own })}
      />
      <PendingOrders
        orders={acct?.orders ?? null}
        error={wholeError ?? acct?.ordersError ?? null}
        onEdit={(row) => setDialog({ type: "edit", row })}
        onCancel={(row) => setDialog({ type: "cancel", row })}
      />
      <p className="text-xs text-slate-500">Positions and orders refresh every 10 s while this tab is visible; nothing is read while it is hidden.</p>

      {dialog?.type === "submit" && <SubmitDialog key={dialog.key} ticket={dialog.ticket} onClose={() => setDialog(null)} onDone={afterAction} />}
      {dialog?.type === "edit" && <EditDialog row={dialog.row} onClose={() => setDialog(null)} onDone={afterAction} />}
      {dialog?.type === "cancel" && <CancelDialog row={dialog.row} onClose={() => setDialog(null)} onDone={afterAction} />}
    </div>
  );
}
