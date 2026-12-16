"use client";

import { useState } from "react";
import {
  DESCRIPTION_HEAD_RE,
  contractLabel,
  filledPrice,
  isOptionSymbol,
  isPendingStatus,
  multilegTitle,
  orderLegs,
  parseOcc,
  sideWords,
  spreadName,
  spreadQuantity,
  type CloseLeg,
} from "@/lib/tradier-orders";
import type { ApiFailure, AttemptRow, GroupsResponse, OrderRow, PositionRow } from "@/lib/tradier-orders-api";
import { orderPayoff, payoffSpec, type PayoffSpec } from "@/lib/tradier-payoff";
import { card, clock, closeItems, dollars, pnlTone, price, primaryButton, signedDollars, smallButton, toggle, type CloseItem } from "./client";
import { PayoffButton } from "./PayoffChart";

function OwnerBadge({ own }: { own: boolean }) {
  return (
    <span
      className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${own ? "bg-blue-100 text-blue-900" : "bg-slate-100 text-slate-600"}`}
    >
      {own ? "This page" : "Other / automated"}
    </span>
  );
}

function StatusText({ status }: { status: string }) {
  const tone =
    status === "filled"
      ? "text-emerald-700"
      : status === "rejected" || status === "refused"
        ? "text-red-700"
        : status === "unknown" || status === "sending"
          ? "font-semibold text-amber-700"
          : isPendingStatus(status)
            ? "text-amber-700"
            : "text-slate-600";
  return <span className={tone}>{status.replace(/_/g, " ")}</span>;
}

/** Shown above a table whose last read failed: the rows below are the last good ones. */
function StaleNote({ error, hasData }: { error: string | null; hasData: boolean }) {
  if (!error) return null;
  return (
    <p role="alert" className="mb-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
      {error}
      {hasData ? " Showing the last good read (stale)." : " Nothing is shown until it can be read: this is not the same as “none”."}
    </p>
  );
}

const th = "whitespace-nowrap px-2 py-1.5 text-left text-xs font-semibold uppercase tracking-wide text-slate-500";
const td = "whitespace-nowrap px-2 py-1.5 align-top text-sm text-slate-800";
/** A leg's line under its order's row. */
const legTd = "whitespace-nowrap px-2 pb-1 align-top text-xs text-slate-500";

/** A row of another app's: faded, no colours, so it reads as disabled. */
const othersRow = "cursor-not-allowed bg-slate-200 opacity-60 grayscale";
const othersTitle = "Not placed from this page: it can't be changed or closed here";

/** "Short" in red or "Long" in green, in front of a contract. */
function LegWord({ quantity }: { quantity: number }) {
  return <span className={`inline-block w-10 font-semibold ${quantity < 0 ? "text-red-700" : "text-emerald-700"}`}>{quantity < 0 ? "Short" : "Long"}</span>;
}

/** What an order trades: the contract, or a spread's name with one line per leg under it. */
function ContractCell({ row }: { row: OrderRow }) {
  if (row.order.class !== "multileg") return <>{row.label}</>;
  return (
    <>
      <span className="block whitespace-nowrap font-semibold leading-5">{multilegTitle(row.order)}</span>
      {orderLegs(row.order).map((leg) => (
        <span key={`${leg.symbol}-${leg.side}`} className="block whitespace-nowrap text-xs leading-5 text-slate-600">
          <LegWord quantity={leg.quantity} /> {contractLabel(leg.symbol)}
        </span>
      ))}
    </>
  );
}

/** The order's side; with legs, one line each under an empty one, level with the legs in the other columns. */
function SideCell({ row }: { row: OrderRow }) {
  const { order } = row;
  if (order.legs.length === 0) return <>{sideWords(order.side)}</>;
  const spread = order.class === "multileg";
  return (
    <>
      <span className="block leading-5">&nbsp;</span>
      {(spread ? orderLegs(order) : order.legs).map((leg, index) => (
        <span key={index} className="block text-xs leading-5 text-slate-600">
          {sideWords(leg.side)}
        </span>
      ))}
    </>
  );
}

/** How many: for a spread the number of spreads, or each leg's size when they differ. */
function quantityText(order: OrderRow["order"]): string {
  if (order.class !== "multileg") return String(order.quantity ?? "—");
  const spreads = spreadQuantity(order);
  if (spreads !== null && order.legs.every((leg) => leg.quantity === spreads)) return String(spreads);
  return orderLegs(order)
    .map((leg) => Math.abs(leg.quantity))
    .join(" / ");
}

/** "@ 12.40", or "@ 1.25 credit" for a spread's net; null when nothing filled yet, or when only the legs have a price (a bracket). */
function fillText(row: OrderRow): string | null {
  const { order } = row;
  if (row.netFill !== null) return `@ ${price(row.netFill)} ${order.type === "debit" ? "debit" : order.type === "credit" ? "credit" : "net"}`;
  const fill = order.legs.length > 0 ? null : filledPrice(order);
  return fill === null ? null : `@ ${price(fill)}`;
}

/** The order's status and fill, then each leg's own fill price; a bracket's legs are orders of their own, so they show their status too. */
function StatusCell({ row }: { row: OrderRow }) {
  const { order } = row;
  const head = (
    <>
      <StatusText status={order.status} /> <span className="text-xs tabular-nums text-slate-500">{fillText(row)}</span>
    </>
  );
  if (order.legs.length === 0) return head;
  const legs =
    order.class === "multileg"
      ? orderLegs(order).map((leg) => ({ status: null, filled: leg.filled }))
      : order.legs.map((leg) => ({ status: leg.status, filled: filledPrice(leg) }));
  return (
    <>
      <span className="block leading-5">{head}</span>
      {legs.map((leg, index) => (
        <span key={index} className="block text-xs leading-5 tabular-nums text-slate-600">
          {leg.status && <StatusText status={leg.status} />} {leg.filled === null ? (leg.status ? "" : "\u00a0") : `@ ${price(leg.filled)}`}
        </span>
      ))}
    </>
  );
}

/** P/L of one of this page's own orders: realised plus open (at the mid price), or where it is counted for a closing order. */
function PnlCell({ row }: { row: OrderRow }) {
  const pnl = row.pnl;
  if (!row.own || !pnl || !pnl.filled) return <span className="text-slate-400">—</span>;
  if (pnl.closes.length > 0 && pnl.openQuantity === 0 && pnl.realized === 0) {
    return <span className="text-xs text-slate-500">Counted on order {pnl.closes.join(", ")}</span>;
  }
  const total = pnl.unrealized === null ? null : pnl.realized + pnl.unrealized;
  const note = pnl.incomplete
    ? "Part of this order could not be priced: a fill without a price, a close of something opened before today, or a position closed outside this page (e.g. expired)."
    : undefined;
  return (
    <div title={note}>
      <span className={`font-semibold tabular-nums ${pnlTone(total ?? pnl.realized)}`}>
        {total === null ? `${signedDollars(pnl.realized)} + ?` : signedDollars(total)}
        {pnl.incomplete ? " *" : ""}
      </span>
      <span className="block text-xs text-slate-500">
        {pnl.openQuantity > 0 ? `${pnl.openQuantity} open${pnl.unrealized === null ? ", no mark yet" : ""}` : "closed"}
        {pnl.openQuantity > 0 && pnl.realized !== 0 ? ` · realised ${signedDollars(pnl.realized)}` : ""}
      </span>
    </div>
  );
}

/**
 * Today's orders: every order on the account today, marked as this page's or
 * another's, plus this page's attempts Tradier never listed. This page's own
 * orders show their P/L, a Cancel button while working and a Close button
 * while what they opened is still open (a spread's legs close together).
 */
export function TodaysOrders({
  orders,
  attempts,
  error,
  logError,
  onCancel,
  onClose,
  onPayoff,
}: {
  orders: OrderRow[] | null;
  attempts: AttemptRow[];
  error: string | null;
  logError: string | null;
  onCancel: (row: OrderRow) => void;
  onClose: (items: CloseItem[]) => void;
  onPayoff: (spec: PayoffSpec) => void;
}) {
  const [show, setShow] = useState<"mine" | "all">("mine");
  const all = orders ?? [];
  const mine = all.filter((row) => row.own);
  const rows = show === "mine" ? mine : all;
  const priced = mine.filter((row) => row.pnl?.filled);
  const realized = priced.reduce((sum, row) => sum + (row.pnl?.realized ?? 0), 0);
  const open = priced.some((row) => row.pnl?.unrealized === null) ? null : priced.reduce((sum, row) => sum + (row.pnl?.unrealized ?? 0), 0);
  return (
    <section className={card} aria-labelledby="todays-orders">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="todays-orders" className="text-base font-semibold text-slate-900">
          Today&apos;s orders
        </h2>
        <div className="flex gap-1.5" role="group" aria-label="Which orders">
          <button type="button" className={toggle(show === "mine")} aria-pressed={show === "mine"} onClick={() => setShow("mine")}>
            This page&apos;s ({mine.length + attempts.length})
          </button>
          <button type="button" className={toggle(show === "all")} aria-pressed={show === "all"} onClick={() => setShow("all")}>
            All ({all.length + attempts.length})
          </button>
        </div>
      </div>
      {priced.length > 0 && (
        <p className="mb-3 text-sm text-slate-600">
          This page&apos;s P/L today:{" "}
          <span className={`font-semibold ${pnlTone(open === null ? realized : realized + open)}`}>
            {open === null ? `${signedDollars(realized)} + ?` : signedDollars(realized + open)}
          </span>{" "}
          (realised <span className={pnlTone(realized)}>{signedDollars(realized)}</span>, open{" "}
          <span className={pnlTone(open)}>{open === null ? "no mark yet" : signedDollars(open)}</span>). Open contracts are valued at the mid price.
        </p>
      )}
      <StaleNote error={error} hasData={orders !== null} />
      {logError && <p className="mb-3 text-sm text-amber-800">{logError}</p>}
      {rows.length === 0 && attempts.length === 0 ? (
        <p className="text-sm text-slate-500">{orders === null ? "Not read yet." : show === "mine" ? "No orders from this page today." : "No orders today."}</p>
      ) : (
        <div className="max-h-96 overflow-auto">
          <table className="min-w-full">
            {/* z: faded rows would otherwise be drawn over it while scrolling. */}
            <thead className="sticky top-0 z-[1] bg-white">
              <tr>
                <th className={th}>Time (ET)</th>
                <th className={th}>Contract</th>
                <th className={th}>Side</th>
                <th className={th}>Qty</th>
                <th className={th}>Status</th>
                <th className={th}>P/L</th>
                <th className={th}>
                  <span className="sr-only">Actions</span>
                </th>
                <th className={th}>Owner</th>
                <th className={th}>Order id</th>
                <th className={th}>Tag</th>
                <th className={th}>Error</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {attempts.map((attempt) => (
                <tr key={`attempt-${attempt.id}`} className="bg-amber-50/40">
                  <td className={td}>{clock(attempt.at)}</td>
                  <td className={`${td} whitespace-normal`} colSpan={3}>
                    {attempt.description.replace(DESCRIPTION_HEAD_RE, "").replace(/\?$/, "")}
                  </td>
                  <td className={td}>
                    <StatusText status={attempt.status} />
                  </td>
                  <td className={td}>—</td>
                  <td className={td} />
                  <td className={td}>
                    <OwnerBadge own />
                  </td>
                  <td className={td}>—</td>
                  <td className={`${td} font-mono text-xs`}>{attempt.tag ?? "—"}</td>
                  <td className={`${td} whitespace-normal text-red-700`}>{attempt.error ?? ""}</td>
                </tr>
              ))}
              {rows.map((row) => {
                const payoff = row.own ? orderPayoff(row.order, `Order ${row.order.id}: ${row.order.class === "multileg" ? multilegTitle(row.order) : row.label}`) : null;
                return (
                <tr key={row.order.id} className={row.own ? "" : othersRow} title={row.own ? undefined : othersTitle}>
                  <td className={td}>{clock(row.order.createDate)}</td>
                  <td className={`${td} whitespace-normal`}>
                    <ContractCell row={row} />
                  </td>
                  <td className={td}>
                    <SideCell row={row} />
                  </td>
                  <td className={`${td} tabular-nums`}>{quantityText(row.order)}</td>
                  <td className={td}>
                    <StatusCell row={row} />
                  </td>
                  <td className={td}>
                    <PnlCell row={row} />
                  </td>
                  <td className={td}>
                    {row.own && (
                      <div className="flex items-center gap-1.5">
                        {payoff && <PayoffButton onClick={() => onPayoff(payoff)} />}
                        {isPendingStatus(row.order.status) && (
                          <button type="button" className={smallButton} onClick={() => onCancel(row)}>
                            Cancel
                          </button>
                        )}
                        {row.closable.length > 0 && (
                          <button type="button" className={smallButton} onClick={() => onClose(closeItems(`Order ${row.order.id}`, row.closable))}>
                            Close {Math.max(...row.closable.map((leg) => Math.abs(leg.quantity)))}
                          </button>
                        )}
                      </div>
                    )}
                  </td>
                  <td className={td}>
                    <OwnerBadge own={row.own} />
                  </td>
                  <td className={`${td} tabular-nums`}>{row.order.id}</td>
                  <td className={`${td} font-mono text-xs`}>{row.order.tag ?? "—"}</td>
                  <td className={`${td} whitespace-normal text-red-700`}>{row.order.reason ?? ""}</td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** The positions one order opened, shown as one row (its legs under it). */
interface PositionGroup {
  key: string;
  orderId: string | null;
  own: boolean;
  rows: PositionRow[];
  /** What closing it closes; empty when nothing of it can be closed from here. */
  legs: CloseLeg[];
}

/** Positions grouped by the order that opened them: this page's first, then newest order first, then those without a known order. */
function groupByOrder(positions: PositionRow[]): PositionGroup[] {
  const groups = new Map<string, PositionGroup>();
  // Short legs first, like the orders.
  for (const row of [...positions].sort((a, b) => Math.sign(a.quantity) - Math.sign(b.quantity) || a.label.localeCompare(b.label))) {
    const key = row.orderId ? `order-${row.orderId}` : `${row.own ? "own" : "other"}-${row.symbol}`;
    const group = groups.get(key) ?? { key, orderId: row.orderId, own: row.own, rows: [], legs: [] };
    group.rows.push(row);
    if (row.closable !== 0) group.legs.push({ symbol: row.symbol, quantity: row.closable });
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => Number(b.own) - Number(a.own) || Number(b.orderId ?? 0) - Number(a.orderId ?? 0));
}

/** "SPX Put Credit Spread", else "SPXW 2026-12-11 6100 C / 6150 C" for legs of one expiration, else how many contracts. */
function groupLabel(rows: PositionRow[]): string {
  if (rows.length === 1) return rows[0].label;
  const name = spreadName(rows);
  if (name) return name;
  const legs = rows.map((row) => parseOcc(row.symbol));
  const first = legs[0];
  if (!first || !legs.every((leg) => leg?.root === first.root && leg.expiration === first.expiration)) return `${rows.length} contracts`;
  return `${first.root} ${first.expiration} ${legs.map((leg) => `${leg!.strike} ${leg!.right === "call" ? "C" : "P"}`).join(" / ")}`;
}

function sumOrNull(values: (number | null)[]): number | null {
  return values.some((value) => value === null) ? null : values.reduce<number>((sum, value) => sum + (value ?? 0), 0);
}

/**
 * Open positions with marks and P/L, one row per order number. Only what this
 * page opened can be closed (at market): one order with its Close button, or
 * several ticked ones with Close selected. With `onGroup`, a button makes the
 * same groups on Tradier's own Positions screen.
 */
export function OpenPositions({
  positions,
  error,
  quotesError,
  onGroup,
  onClose,
  onPayoff,
}: {
  positions: PositionRow[] | null;
  error: string | null;
  quotesError: string | null;
  onGroup: (() => Promise<GroupsResponse | ApiFailure>) | null;
  onClose: (items: CloseItem[]) => void;
  onPayoff: (spec: PayoffSpec) => void;
}) {
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [grouping, setGrouping] = useState(false);
  const [grouped, setGrouped] = useState<GroupsResponse | ApiFailure | null>(null);
  const groups = groupByOrder(positions ?? []);
  const closable = groups.filter((group) => group.legs.length > 0);
  // Ticks of rows that are gone (closed) or closing already no longer count.
  const selected = closable.filter((group) => ticked.has(group.key));
  const total = (positions ?? []).reduce((sum, row) => sum + (row.pnl ?? 0), 0);
  const ownTotal = (positions ?? []).filter((row) => row.own).reduce((sum, row) => sum + (row.pnl ?? 0), 0);
  const tick = (keys: string[], on: boolean) =>
    setTicked((before) => {
      const next = new Set(before);
      for (const key of keys) {
        if (on) next.add(key);
        else next.delete(key);
      }
      return next;
    });
  const groupInTradier = async () => {
    if (!onGroup) return;
    setGrouping(true);
    setGrouped(await onGroup());
    setGrouping(false);
  };
  const close = (which: PositionGroup[]) => onClose(which.flatMap((group) => closeItems(group.orderId ? `Order ${group.orderId}` : groupLabel(group.rows), group.legs)));

  return (
    <section className={card} aria-labelledby="open-positions">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="open-positions" className="text-base font-semibold text-slate-900">
          Open positions
        </h2>
        <div className="flex flex-wrap items-center gap-3">
          {groups.length > 0 && (
            <p className="text-sm text-slate-600">
              Unrealised P/L: <span className={`font-semibold ${pnlTone(total)}`}>{signedDollars(total)}</span> (this page&apos;s:{" "}
              <span className={`font-semibold ${pnlTone(ownTotal)}`}>{signedDollars(ownTotal)}</span>)
            </p>
          )}
          {onGroup && (
            <button
              type="button"
              className={smallButton}
              disabled={grouping || positions === null}
              title="Makes a named group on Tradier's Positions screen for each open order from this page, and removes this page's groups for closed orders. Positions and other groups are not changed."
              onClick={() => void groupInTradier()}
            >
              {grouping ? "Grouping…" : "Group in Tradier"}
            </button>
          )}
          {groups.length > 0 && (
            <button type="button" className={primaryButton} disabled={selected.length === 0} onClick={() => close(selected)}>
              Close selected ({selected.length})
            </button>
          )}
        </div>
      </div>
      {grouped && (
        <div role="status" className={`mb-3 text-sm ${grouped.ok ? "text-slate-700" : "text-red-700"}`}>
          <p>{grouped.ok ? grouped.message : grouped.error}</p>
          {grouped.ok && grouped.notes.length > 0 && (
            <ul className="mt-1 list-disc space-y-0.5 pl-5 text-amber-800">
              {grouped.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      <StaleNote error={error} hasData={positions !== null} />
      {quotesError && <p className="mb-3 text-sm text-amber-800">{quotesError}</p>}
      {positions === null ? (
        <p className="text-sm text-slate-500">Not read yet.</p>
      ) : groups.length === 0 ? (
        <p className="text-sm text-slate-500">The account is flat (Tradier reports no positions).</p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="min-w-full">
              <thead>
                <tr>
                  <th className={th}>
                    <input
                      type="checkbox"
                      aria-label="Select every order that can be closed"
                      checked={closable.length > 0 && selected.length === closable.length}
                      disabled={closable.length === 0}
                      onChange={(e) => tick(closable.map((group) => group.key), e.target.checked)}
                    />
                  </th>
                  <th className={th}>Order id</th>
                  <th className={th}>Contract</th>
                  <th className={`${th} text-right`}>Qty</th>
                  <th className={`${th} text-right`}>Cost basis</th>
                  <th className={`${th} text-right`}>Mark</th>
                  <th className={`${th} text-right`}>P/L</th>
                  <th className={th}>Owner</th>
                  <th className={th}>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              {groups.map((group) => (
                <GroupRows
                  key={group.key}
                  group={group}
                  ticked={group.legs.length > 0 && ticked.has(group.key)}
                  onTick={(on) => tick([group.key], on)}
                  onClose={() => close([group])}
                  onPayoff={onPayoff}
                />
              ))}
            </table>
          </div>
          <p className="mt-2 text-xs text-slate-500">
            Contracts opened by the same order are one row: green in profit, red at a loss. Grey rows were not placed from this page, so they can&apos;t be
            ticked or closed here. An order id of — means Tradier no
            longer lists the order that opened it (it lists only today&apos;s).
          </p>
        </>
      )}
    </section>
  );
}

/** An order's colours: its background and left bar say profit or loss (blue while ticked); another app's is grey. */
function groupTone(own: boolean, ticked: boolean, pnl: number | null): string {
  if (!own) return `border-l-slate-300 ${othersRow}`;
  const bar = !pnl ? "border-l-slate-300" : pnl > 0 ? "border-l-emerald-500" : "border-l-red-500";
  const background = ticked ? "bg-blue-100" : !pnl ? "" : pnl > 0 ? "bg-emerald-50" : "bg-red-50";
  return `${bar} ${background}`;
}

/** One order's positions: the merged row, then a line per leg when there are several. */
function GroupRows({
  group,
  ticked,
  onTick,
  onClose,
  onPayoff,
}: {
  group: PositionGroup;
  ticked: boolean;
  onTick: (on: boolean) => void;
  onClose: () => void;
  onPayoff: (spec: PayoffSpec) => void;
}) {
  const { rows } = group;
  const single = rows.length === 1 ? rows[0] : null;
  const name = groupLabel(rows);
  const count = Math.abs(rows[0].quantity);
  const pnl = sumOrNull(rows.map((row) => row.pnl));
  const canClose = group.legs.length > 0;
  // What it pays at expiration against what was paid for it (Tradier's cost basis: − for a short).
  const payoff = group.own
    ? payoffSpec({
        title: `${group.orderId ? `Order ${group.orderId}: ` : ""}${name}`,
        legs: rows.map((row) => ({ symbol: row.symbol, quantity: row.quantity })),
        cash: -rows.reduce((sum, row) => sum + row.costBasis, 0),
        nowPnl: pnl,
        basis: "the cost basis",
      })
    : null;
  return (
    <tbody className={`border-l-4 border-t border-t-slate-200 ${groupTone(group.own, ticked, pnl)}`} title={group.own ? undefined : othersTitle}>
      <tr>
        <td className={td}>
          <input
            type="checkbox"
            aria-label={`Select ${group.orderId ? `order ${group.orderId}, ` : ""}${name}`}
            title={!canClose && group.own ? "Nothing left to close here" : undefined}
            checked={ticked}
            disabled={!canClose}
            className="disabled:cursor-not-allowed"
            onChange={(e) => onTick(e.target.checked)}
          />
        </td>
        <td className={`${td} tabular-nums`}>{group.orderId ?? "—"}</td>
        <td className={`${td} ${single ? "" : "font-semibold"}`}>
          {single && <LegWord quantity={single.quantity} />} {name}
        </td>
        <td className={`${td} text-right tabular-nums`}>{single ? single.quantity : rows.every((row) => Math.abs(row.quantity) === count) ? count : "—"}</td>
        <td className={`${td} text-right tabular-nums`}>{dollars(sumOrNull(rows.map((row) => row.costBasis)))}</td>
        <td className={`${td} text-right tabular-nums`}>{single ? price(single.last) : ""}</td>
        <td className={`${td} text-right font-semibold tabular-nums ${pnlTone(pnl)}`}>{signedDollars(pnl)}</td>
        <td className={td}>
          <OwnerBadge own={group.own} />
        </td>
        <td className={td}>
          <div className="flex items-center gap-1.5">
            {payoff && <PayoffButton onClick={() => onPayoff(payoff)} />}
            {canClose ? (
              <button type="button" className={smallButton} onClick={onClose}>
                Close
              </button>
            ) : (
              group.own && (
                <span className="text-xs text-slate-500">
                  {single && !isOptionSymbol(single.symbol) && single.quantity < 0 ? "Short stock is not closed here" : "Close order working"}
                </span>
              )
            )}
          </div>
        </td>
      </tr>
      {!single &&
        rows.map((row) => (
          <tr key={row.symbol}>
            <td className={legTd} colSpan={2} />
            <td className={legTd}>
              <LegWord quantity={row.quantity} /> {row.label}
            </td>
            <td className={`${legTd} text-right tabular-nums`}>{row.quantity}</td>
            <td className={`${legTd} text-right tabular-nums`}>{dollars(row.costBasis)}</td>
            <td className={`${legTd} text-right tabular-nums`}>{price(row.last)}</td>
            <td className={`${legTd} text-right tabular-nums ${pnlTone(row.pnl)}`}>{signedDollars(row.pnl)}</td>
            <td className={legTd} colSpan={2} />
          </tr>
        ))}
    </tbody>
  );
}

/** Working orders; Edit and Cancel only on this page's own. */
export function PendingOrders({
  orders,
  error,
  onEdit,
  onCancel,
}: {
  orders: OrderRow[] | null;
  error: string | null;
  onEdit: (row: OrderRow) => void;
  onCancel: (row: OrderRow) => void;
}) {
  const rows = (orders ?? []).filter((row) => isPendingStatus(row.order.status)).sort((a, b) => Number(b.own) - Number(a.own));
  return (
    <section className={card} aria-labelledby="pending-orders">
      <h2 id="pending-orders" className="mb-3 text-base font-semibold text-slate-900">
        Pending orders
      </h2>
      <StaleNote error={error} hasData={orders !== null} />
      {orders === null ? (
        <p className="text-sm text-slate-500">Not read yet.</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-slate-500">No working orders.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="min-w-full">
            <thead>
              <tr>
                <th className={th}>Time (ET)</th>
                <th className={th}>Contract</th>
                <th className={th}>Side</th>
                <th className={th}>Qty</th>
                <th className={th}>Type</th>
                <th className={th}>Price / stop</th>
                <th className={th}>Duration</th>
                <th className={th}>Status</th>
                <th className={th}>Owner</th>
                <th className={th}>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((row) => {
                const { order } = row;
                return (
                  <tr key={order.id} className={row.own ? "" : othersRow} title={row.own ? undefined : othersTitle}>
                    <td className={td}>{clock(order.createDate)}</td>
                    <td className={`${td} whitespace-normal`}>
                      <ContractCell row={row} />
                    </td>
                    <td className={td}>
                      <SideCell row={row} />
                    </td>
                    <td className={`${td} tabular-nums`}>{quantityText(order)}</td>
                    <td className={td}>{order.type ?? order.class}</td>
                    <td className={`${td} tabular-nums`}>{order.type === "stop" ? price(order.stop) : price(order.price)}</td>
                    <td className={td}>{order.duration ?? "—"}</td>
                    <td className={td}>
                      <StatusCell row={row} />
                    </td>
                    <td className={td}>
                      <OwnerBadge own={row.own} />
                    </td>
                    <td className={td}>
                      {row.own && (
                        <div className="flex items-center gap-1.5">
                          {row.editBlocked ? (
                            <span className="text-xs text-slate-500" title={row.editBlocked}>
                              Cancel and place again to change
                            </span>
                          ) : (
                            <button type="button" className={smallButton} onClick={() => onEdit(row)}>
                              Edit
                            </button>
                          )}
                          <button type="button" className={smallButton} onClick={() => onCancel(row)}>
                            Cancel
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
