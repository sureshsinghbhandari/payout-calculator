"use client";

import { useId, useRef, useState } from "react";
import { todayEastern } from "@/lib/time";
import type { ChainOption, OptionRight, Ticket, TradierAccountKind } from "@/lib/tradier-orders";
import type {
  AccountChoice,
  AccountResponse,
  AttemptRow,
  Balances,
  ChainResponse,
  GroupsResponse,
  MarketResponse,
  OrderRow,
  PositionRow,
  QuotesResponse,
} from "@/lib/tradier-orders-api";
import { OpenPositions, PendingOrders, TodaysOrders } from "./AccountTables";
import type { PayoffSpec } from "@/lib/tradier-payoff";
import { CancelDialog, CloseManyDialog, EditDialog, SubmitDialog } from "./Dialogs";
import { OptionsView } from "./OptionsView";
import { PayoffDialog } from "./PayoffChart";
import { StocksView } from "./StocksView";
import { callApi, card, clock, dollars, input, label, price, smallButton, toggle, useChoices, usePoll, withAccount, type CloseItem, type PollOutcome } from "./client";

/** The account parts as the page shows them: each the last good read, with the error of the latest read when it failed (stale). */
interface AccountView {
  kind: TradierAccountKind;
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

/** An open confirmation, pinned to the account it was opened for. */
type DialogState =
  | null
  | { type: "submit"; account: TradierAccountKind; ticket: Ticket; key: number }
  | { type: "close-many"; account: TradierAccountKind; items: CloseItem[]; key: number }
  | { type: "edit"; account: TradierAccountKind; row: OrderRow }
  | { type: "cancel"; account: TradierAccountKind; row: OrderRow }
  | { type: "payoff"; account: TradierAccountKind; spec: PayoffSpec; spot: number | null; key: number };

function outcome<T extends { ok: true }>(result: T | { ok: false; error: string; retryAfterMs?: number }): PollOutcome<T> {
  return result.ok ? { ok: true, value: result } : { ok: false, error: result.error, retryAfterMs: result.retryAfterMs ?? null };
}

function daysUntil(date: string): number {
  return Math.round((Date.parse(`${date}T12:00:00Z`) - Date.parse(`${todayEastern()}T12:00:00Z`)) / 86_400_000);
}

/** The account to show: the one chosen in this tab, else paper when it is set up, else the first. */
function pickAccount(accounts: AccountChoice[], chosen: TradierAccountKind | null): AccountChoice {
  return accounts.find((a) => a.kind === chosen) ?? accounts.find((a) => a.kind === "paper") ?? accounts[0];
}

/**
 * The Trading orders page: places, watches, edits and cancels stock and
 * option orders on a Tradier account, through this app's own server routes.
 * With both set up, a switch picks the paper (practice) account or the LIVE
 * one. The choice belongs to this browser tab and every visit starts on
 * paper; every request and every confirmation names the account. Polls only
 * while the tab is visible (chain / quote every 5 s, positions and orders
 * every 10 s, balances every 30 s), one request at a time per kind, backing
 * off on rate limits.
 */
export function OrdersPage({ accounts }: { accounts: AccountChoice[] }) {
  const [choices, update] = useChoices();
  const { view, symbols, symbol, right, ticket: ticketMode } = choices;
  const [chosen, setChosen] = useState<TradierAccountKind | null>(null);
  const account = pickAccount(accounts, chosen);
  const kind = account.kind;
  const live = kind === "live";
  /** The broker's name without the account part ("Suresh Tradier Live" → "Suresh Tradier"). */
  const broker = account.label.replace(/\s+(Live|Paper)$/i, "");
  const [dialog, setDialog] = useState<DialogState>(null);
  const [newSymbol, setNewSymbol] = useState("");
  const ids = { symbol: useId(), add: useId(), expiration: useId() };
  const api = (path: string) => withAccount(path, kind);

  // ---- market data (from the chosen account's Tradier: the paper account's is 15 minutes delayed)
  const market = usePoll<MarketResponse>(
    view === "options" ? `${kind}:market:${symbol}` : null,
    async () => outcome<MarketResponse>(await callApi<MarketResponse>(api(`/market?symbol=${encodeURIComponent(symbol)}`))),
    5 * 60_000,
  );
  const expirations = market.data?.expirations ?? [];
  const expiration = choices.expiration && expirations.includes(choices.expiration) ? choices.expiration : (expirations[0] ?? null);

  const chain = usePoll<ChainResponse>(
    view === "options" && expiration ? `${kind}:chain:${symbol}:${expiration}` : null,
    async () => outcome<ChainResponse>(await callApi<ChainResponse>(api(`/chain?symbol=${encodeURIComponent(symbol)}&expiration=${expiration}`))),
    5_000,
  );
  const stockQuote = usePoll<QuotesResponse>(
    view === "stocks" ? `${kind}:quote:${symbol}` : null,
    async () => outcome<QuotesResponse>(await callApi<QuotesResponse>(api(`/quotes?symbols=${encodeURIComponent(symbol)}`))),
    5_000,
  );
  const spot = chain.data?.quote?.last ?? market.data?.quote?.last ?? null;

  // ---- account (positions, orders; balances every third read)
  const reads = useRef(0);
  const lastView = useRef<AccountView | null>(null);
  const accountPoll = usePoll<AccountView>(
    `${kind}:account`,
    async () => {
      const withBalances = reads.current++ % 3 === 0;
      const result = await callApi<AccountResponse>(api(`/account${withBalances ? "?balances=1" : ""}`));
      if (!result.ok) return { ok: false, error: result.error, retryAfterMs: result.retryAfterMs ?? null };
      // The last good read only counts for the same account.
      const prev = lastView.current?.kind === result.account.kind ? lastView.current : null;
      const next: AccountView = {
        kind: result.account.kind,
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
  const acct = accountPoll.data?.kind === kind ? accountPoll.data : null;
  const wholeError = accountPoll.error;

  const refreshChain = async (): Promise<ChainOption[] | null> => (await chain.refresh())?.options ?? null;
  const submit = (ticket: Ticket) => setDialog({ type: "submit", account: kind, ticket, key: Date.now() });
  // The page's own price of the underlying when it is the one charted; otherwise the popup reads it.
  const payoff = (spec: PayoffSpec) => setDialog({ type: "payoff", account: kind, spec, spot: spec.underlying === symbol ? spot : null, key: Date.now() });
  const close = (items: CloseItem[]) => {
    if (items.length === 1) submit(items[0].ticket);
    else if (items.length > 1) setDialog({ type: "close-many", account: kind, items, key: Date.now() });
  };
  const afterAction = () => void accountPoll.refresh();
  const switchAccount = (next: TradierAccountKind) => {
    if (next === kind) return;
    setDialog(null);
    reads.current = 0;
    setChosen(next);
    update({ expiration: null });
  };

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

  return (
    <div className="space-y-4">
      {/* Header: the account, its LIVE / paper marker and the option buying power. */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Trading orders</h1>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-slate-700">
            {/* One broker, two accounts: "Suresh Tradier" with a Live | Paper switch. */}
            <span className="font-semibold">{accounts.length > 1 ? broker : account.label}</span>
            {accounts.length > 1 && (
              <div className="inline-flex overflow-hidden rounded-lg border border-slate-300" role="group" aria-label="Account">
                {[...accounts]
                  .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "live" ? -1 : 1))
                  .map((a) => {
                    const active = a.kind === kind;
                    const tone = !active ? "bg-white text-slate-600 hover:bg-slate-50" : a.kind === "live" ? "bg-red-600 text-white" : "bg-emerald-600 text-white";
                    return (
                      <button
                        key={a.kind}
                        type="button"
                        className={`px-3 py-1 text-xs font-bold uppercase tracking-wide ${tone}`}
                        aria-pressed={active}
                        title={a.label}
                        onClick={() => switchAccount(a.kind)}
                      >
                        {a.kind === "live" ? "Live" : "Paper"}
                      </button>
                    );
                  })}
              </div>
            )}
            {live ? (
              <span className="rounded-full border border-red-300 bg-red-100 px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-red-800">Live · real money</span>
            ) : (
              <span className="rounded-full border border-emerald-300 bg-emerald-100 px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-emerald-800">
                Paper · practice, no real money
              </span>
            )}
            <span className="text-slate-500">Account {account.masked}</span>
          </div>
        </div>
        <div className="text-right">
          <p className={label}>Option buying power</p>
          <p className="text-xl font-semibold tabular-nums text-slate-900">{dollars(acct?.balances?.optionBuyingPower ?? null)}</p>
          {acct?.balancesError && <p className="text-xs text-amber-700">{acct.balancesError}</p>}
          <p className="text-xs text-slate-500">Updated {acct ? clock(acct.at) : "—"} ET</p>
        </div>
      </div>

      {live ? (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900">
          This account also runs automated strategies. Orders from this page carry an <code className="font-mono">ext-</code> tag; Edit, Cancel and Close work
          only on this page&apos;s own orders and positions. Nothing here acts by itself, and every order is confirmed first.
        </p>
      ) : (
        <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-900">
          Paper account: orders go to Tradier&apos;s sandbox, fills are simulated and nothing touches real money. Prices here come from the sandbox and are
          15 minutes delayed, so a limit order fills against those prices, not the live market&apos;s.
        </p>
      )}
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
              <span className={label}>Spot{live ? "" : " (15 min delayed)"}</span>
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
          onPayoff={payoff}
        />
      ) : (
        <StocksView
          symbol={symbol}
          quote={stockQuote.data?.quotes.find((q) => q.symbol === symbol) ?? null}
          quoteError={stockQuote.error}
          quoteLoading={stockQuote.loading}
          onSubmit={submit}
        />
      )}

      <TodaysOrders
        orders={acct?.orders ?? null}
        attempts={acct?.attempts ?? []}
        error={wholeError ?? acct?.ordersError ?? null}
        logError={acct?.logError ?? null}
        onCancel={(row) => setDialog({ type: "cancel", account: kind, row })}
        onClose={close}
        onPayoff={payoff}
      />
      <OpenPositions
        key={kind}
        positions={acct?.positions ?? null}
        error={wholeError ?? acct?.positionsError ?? null}
        quotesError={acct?.quotesError ?? null}
        onGroup={live ? null : () => callApi<GroupsResponse>(api("/groups"), { method: "POST" })}
        onClose={close}
        onPayoff={payoff}
      />
      <PendingOrders
        orders={acct?.orders ?? null}
        error={wholeError ?? acct?.ordersError ?? null}
        onEdit={(row) => setDialog({ type: "edit", account: kind, row })}
        onCancel={(row) => setDialog({ type: "cancel", account: kind, row })}
      />
      <p className="text-xs text-slate-500">Positions and orders refresh every 10 s while this tab is visible; nothing is read while it is hidden.</p>

      {dialog?.type === "submit" && <SubmitDialog key={dialog.key} account={dialog.account} ticket={dialog.ticket} onClose={() => setDialog(null)} onDone={afterAction} />}
      {dialog?.type === "close-many" && (
        <CloseManyDialog key={dialog.key} account={dialog.account} items={dialog.items} onClose={() => setDialog(null)} onDone={afterAction} />
      )}
      {dialog?.type === "edit" && <EditDialog account={dialog.account} row={dialog.row} onClose={() => setDialog(null)} onDone={afterAction} />}
      {dialog?.type === "cancel" && <CancelDialog account={dialog.account} row={dialog.row} onClose={() => setDialog(null)} onDone={afterAction} />}
      {dialog?.type === "payoff" && <PayoffDialog key={dialog.key} account={dialog.account} spec={dialog.spec} spot={dialog.spot} onClose={() => setDialog(null)} />}
    </div>
  );
}
