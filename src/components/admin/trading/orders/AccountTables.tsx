"use client";

import { useState } from "react";
import { isOptionSymbol, isPendingStatus, sideWords, type Ownership } from "@/lib/tradier-orders";
import type { AttemptRow, OrderRow, PositionRow } from "@/lib/tradier-orders-api";
import { card, clock, dollars, pnlTone, price, signedDollars, smallButton, toggle } from "./client";

export function OwnerBadge({ ownership }: { ownership: Ownership }) {
  const styles: Record<Ownership, [string, string]> = {
    own: ["This page", "bg-blue-100 text-blue-900"],
    mixed: ["Partly this page", "bg-indigo-100 text-indigo-900"],
    other: ["Other / automated", "bg-slate-100 text-slate-600"],
  };
  const [text, style] = styles[ownership];
  return <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${style}`}>{text}</span>;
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

function sideText(row: OrderRow): string {
  const { order } = row;
  if (order.legs.length > 0) return order.legs.map((leg) => sideWords(leg.side)).join(" / ");
  return sideWords(order.side);
}

function fillText(row: OrderRow): string | null {
  const { order } = row;
  if (row.netFill !== null) return `@ ${price(row.netFill)} ${order.type === "debit" ? "debit" : order.type === "credit" ? "credit" : "net"}`;
  const fill = order.legs.length > 0 ? order.legs[0].avgFillPrice : order.avgFillPrice;
  return fill ? `@ ${price(fill)}` : null;
}

/** Today's orders: every order on the account today, marked as this page's or another's, plus this page's attempts Tradier never listed. */
export function TodaysOrders({
  orders,
  attempts,
  error,
  logError,
}: {
  orders: OrderRow[] | null;
  attempts: AttemptRow[];
  error: string | null;
  logError: string | null;
}) {
  const [show, setShow] = useState<"mine" | "all">("mine");
  const all = orders ?? [];
  const mine = all.filter((row) => row.own);
  const rows = show === "mine" ? mine : all;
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
      <StaleNote error={error} hasData={orders !== null} />
      {logError && <p className="mb-3 text-sm text-amber-800">{logError}</p>}
      {rows.length === 0 && attempts.length === 0 ? (
        <p className="text-sm text-slate-500">{orders === null ? "Not read yet." : show === "mine" ? "No orders from this page today." : "No orders today."}</p>
      ) : (
        <div className="max-h-96 overflow-auto">
          <table className="min-w-full">
            <thead className="sticky top-0 bg-white">
              <tr>
                <th className={th}>Time (ET)</th>
                <th className={th}>Contract</th>
                <th className={th}>Side</th>
                <th className={th}>Qty</th>
                <th className={th}>Class</th>
                <th className={th}>Status</th>
                <th className={th}>Order id</th>
                <th className={th}>Tag</th>
                <th className={th}>Owner</th>
                <th className={th}>Error</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {attempts.map((attempt) => (
                <tr key={`attempt-${attempt.id}`} className="bg-amber-50/40">
                  <td className={td}>{clock(attempt.at)}</td>
                  <td className={`${td} whitespace-normal`} colSpan={4}>
                    {attempt.description.replace(/^Send a real \w+ order to your LIVE account: /, "").replace(/\?$/, "")}
                  </td>
                  <td className={td}>
                    <StatusText status={attempt.status} />
                  </td>
                  <td className={td}>—</td>
                  <td className={`${td} font-mono text-xs`}>{attempt.tag ?? "—"}</td>
                  <td className={td}>
                    <OwnerBadge ownership="own" />
                  </td>
                  <td className={`${td} whitespace-normal text-red-700`}>{attempt.error ?? ""}</td>
                </tr>
              ))}
              {rows.map((row) => (
                <tr key={row.order.id}>
                  <td className={td}>{clock(row.order.createDate)}</td>
                  <td className={`${td} whitespace-normal`}>{row.label}</td>
                  <td className={td}>{sideText(row)}</td>
                  <td className={`${td} tabular-nums`}>{row.order.quantity ?? "—"}</td>
                  <td className={td}>{row.order.class}</td>
                  <td className={td}>
                    <StatusText status={row.order.status} /> <span className="text-xs text-slate-500">{fillText(row)}</span>
                  </td>
                  <td className={`${td} tabular-nums`}>{row.order.id}</td>
                  <td className={`${td} font-mono text-xs`}>{row.order.tag ?? "—"}</td>
                  <td className={td}>
                    <OwnerBadge ownership={row.own ? "own" : "other"} />
                  </td>
                  <td className={`${td} whitespace-normal text-red-700`}>{row.order.reason ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** Open positions with marks and P/L; Close (at market) only for what this page opened. */
export function OpenPositions({
  positions,
  error,
  quotesError,
  onClose,
}: {
  positions: PositionRow[] | null;
  error: string | null;
  quotesError: string | null;
  onClose: (row: PositionRow) => void;
}) {
  const rows = [...(positions ?? [])].sort((a, b) => (a.ownership === b.ownership ? a.label.localeCompare(b.label) : a.ownership === "other" ? 1 : -1));
  const total = rows.reduce((sum, row) => sum + (row.pnl ?? 0), 0);
  const ownTotal = rows.filter((row) => row.ownership === "own").reduce((sum, row) => sum + (row.pnl ?? 0), 0);
  return (
    <section className={card} aria-labelledby="open-positions">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="open-positions" className="text-base font-semibold text-slate-900">
          Open positions
        </h2>
        {positions && positions.length > 0 && (
          <p className="text-sm text-slate-600">
            Unrealised P/L: <span className={`font-semibold ${pnlTone(total)}`}>{signedDollars(total)}</span> (this page&apos;s:{" "}
            <span className={`font-semibold ${pnlTone(ownTotal)}`}>{signedDollars(ownTotal)}</span>)
          </p>
        )}
      </div>
      <StaleNote error={error} hasData={positions !== null} />
      {quotesError && <p className="mb-3 text-sm text-amber-800">{quotesError}</p>}
      {positions === null ? (
        <p className="text-sm text-slate-500">Not read yet.</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-slate-500">The account is flat (Tradier reports no positions).</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="min-w-full">
            <thead>
              <tr>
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
            <tbody className="divide-y divide-slate-100">
              {rows.map((row) => {
                const shortStock = !isOptionSymbol(row.symbol) && row.quantity < 0;
                return (
                  <tr key={row.symbol}>
                    <td className={td}>{row.label}</td>
                    <td className={`${td} text-right tabular-nums`}>{row.quantity}</td>
                    <td className={`${td} text-right tabular-nums`}>{dollars(row.costBasis)}</td>
                    <td className={`${td} text-right tabular-nums`}>{price(row.last)}</td>
                    <td className={`${td} text-right font-semibold tabular-nums ${pnlTone(row.pnl)}`}>{signedDollars(row.pnl)}</td>
                    <td className={td}>
                      <OwnerBadge ownership={row.ownership} />
                      {row.ownership === "mixed" && <span className="ml-1 text-xs text-slate-500">({Math.abs(row.own)} of {Math.abs(row.quantity)})</span>}
                    </td>
                    <td className={td}>
                      {row.ownership !== "other" &&
                        (shortStock ? (
                          <span className="text-xs text-slate-500">Short stock is not closed here</span>
                        ) : (
                          <button type="button" className={smallButton} onClick={() => onClose(row)}>
                            {row.ownership === "mixed" ? `Close mine (${Math.abs(row.own)})` : "Close"}
                          </button>
                        ))}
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
                  <tr key={order.id}>
                    <td className={td}>{clock(order.createDate)}</td>
                    <td className={`${td} whitespace-normal`}>{row.label}</td>
                    <td className={td}>{sideText(row)}</td>
                    <td className={`${td} tabular-nums`}>{order.quantity ?? "—"}</td>
                    <td className={td}>{order.type ?? order.class}</td>
                    <td className={`${td} tabular-nums`}>{order.type === "stop" ? price(order.stop) : price(order.price)}</td>
                    <td className={td}>{order.duration ?? "—"}</td>
                    <td className={td}>
                      <StatusText status={order.status} />
                    </td>
                    <td className={td}>
                      <OwnerBadge ownership={row.own ? "own" : "other"} />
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
