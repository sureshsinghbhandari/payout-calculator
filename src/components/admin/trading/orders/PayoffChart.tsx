"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { contractLabel, type TradierAccountKind } from "@/lib/tradier-orders";
import type { QuotesResponse } from "@/lib/tradier-orders-api";
import {
  payoffAt,
  payoffRange,
  payoffSummary,
  type PayoffSpec,
} from "@/lib/tradier-payoff";
import { Modal } from "./Dialogs";
import {
  callApi,
  dollars,
  signedDollars,
  smallButton,
  withAccount,
} from "./client";

/** Profit and loss: emerald-600 / red-600 (checked for colour-blind separation; position above / below zero says it too). */
const PROFIT = "#059669";
const LOSS = "#dc2626";

/** The small chart icon that opens the payoff popup. */
export function PayoffButton({
  onClick,
  disabled = false,
}: {
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className="inline-flex items-center rounded-lg border border-slate-300 bg-white p-1.5 text-slate-700 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
      aria-label="Payoff chart"
      title="Payoff chart"
      disabled={disabled}
      onClick={onClick}
    >
      <svg
        viewBox="0 0 16 16"
        width="16"
        height="16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
      >
        <path d="M1.5 1.5v13h13" />
        <path d="M3.5 11.5h3l4-6h4" />
      </svg>
    </button>
  );
}

/** About `count` round tick values covering min..max (steps of 1, 2, 2.5 or 5 × 10ⁿ). */
function niceTicks(
  min: number,
  max: number,
  count: number,
): { ticks: number[]; step: number } {
  const span = max - min || Math.abs(max) || 1;
  const raw = span / count;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step =
    [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((s) => s >= raw) ??
    10 * magnitude;
  const ticks: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-9; v += step)
    ticks.push(Number(v.toFixed(10)));
  return { ticks, step };
}

const priceText = (value: number) =>
  value.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
const axisPrice = (value: number) =>
  value.toLocaleString("en-US", { maximumFractionDigits: 2 });

/** The container's width, so text in the chart stays its real size on any screen. */
function useWidth(fallback: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) =>
      setWidth(Math.max(280, Math.round(entry.contentRect.width))),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

function PayoffPlot({ spec, spot }: { spec: PayoffSpec; spot: number | null }) {
  const [boxRef, width] = useWidth(560);
  const clipId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const summary = useMemo(() => payoffSummary(spec), [spec]);
  const [lo, hi] = payoffRange(summary, spot);
  const [hover, setHover] = useState<number | null>(null);

  const xs = [lo, ...summary.kinks.filter((k) => k > lo && k < hi), hi];
  const points = xs.map((x) => ({ x, y: payoffAt(spec, x) }));
  const now =
    spot !== null && spec.nowPnl !== null ? { x: spot, y: spec.nowPnl } : null;
  const ys = [0, ...points.map((p) => p.y), ...(now ? [now.y] : [])];
  const yTicks = niceTicks(Math.min(...ys), Math.max(...ys), 5);
  const yMin = Math.floor(Math.min(...ys) / yTicks.step) * yTicks.step;
  const yMax =
    Math.ceil(Math.max(...ys) / yTicks.step) * yTicks.step || yTicks.step;
  const yGrid = niceTicks(yMin, yMax, 5).ticks;
  const xTicks = niceTicks(lo, hi, width < 420 ? 4 : 6).ticks;

  const height = 280;
  const margin = { top: 26, right: 16, bottom: 30, left: 76 };
  const plotW = width - margin.left - margin.right;
  const plotH = height - margin.top - margin.bottom;
  const sx = (x: number) => margin.left + ((x - lo) / (hi - lo)) * plotW;
  const sy = (y: number) =>
    margin.top + (1 - (y - yMin) / (yMax - yMin || 1)) * plotH;
  const zeroY = sy(0);
  const line = points
    .map(
      (p, i) =>
        `${i === 0 ? "M" : "L"}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`,
    )
    .join("");
  const area = `${line}L${sx(hi).toFixed(1)},${zeroY.toFixed(1)}L${sx(lo).toFixed(1)},${zeroY.toFixed(1)}Z`;

  const fromPointer = (clientX: number, svg: SVGSVGElement) => {
    const box = svg.getBoundingClientRect();
    const x = lo + ((clientX - box.left - margin.left) / plotW) * (hi - lo);
    setHover(Math.min(hi, Math.max(lo, x)));
  };
  const nudge = (key: string, shift: boolean) => {
    const step = ((hi - lo) / 100) * (shift ? 10 : 1);
    const start = hover ?? spot ?? (lo + hi) / 2;
    if (key === "ArrowLeft") setHover(Math.max(lo, start - step));
    else if (key === "ArrowRight") setHover(Math.min(hi, start + step));
    else if (key === "Home") setHover(lo);
    else if (key === "End") setHover(hi);
    else return false;
    return true;
  };
  const hoverValue = hover === null ? null : payoffAt(spec, hover);
  const tipLeft = hover === null ? 0 : sx(hover);
  const spotLabelEnd = spot !== null && sx(spot) > width - 120;

  return (
    <div ref={boxRef} className="relative">
      <svg
        width={width}
        height={height}
        role="img"
        aria-label={`Payoff at expiration from ${axisPrice(lo)} to ${axisPrice(hi)}. Use the left and right arrow keys to read the profit or loss at a price.`}
        tabIndex={0}
        className="block touch-none select-none rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
        onPointerMove={(e) => fromPointer(e.clientX, e.currentTarget)}
        onPointerDown={(e) => fromPointer(e.clientX, e.currentTarget)}
        onPointerLeave={() => setHover(null)}
        onFocus={() => setHover((h) => h ?? spot ?? (lo + hi) / 2)}
        onBlur={() => setHover(null)}
        onKeyDown={(e) => {
          if (nudge(e.key, e.shiftKey)) e.preventDefault();
        }}
      >
        <defs>
          <clipPath id={`${clipId}-up`}>
            <rect
              x={margin.left}
              y={0}
              width={plotW}
              height={Math.max(0, zeroY)}
            />
          </clipPath>
          <clipPath id={`${clipId}-down`}>
            <rect
              x={margin.left}
              y={zeroY}
              width={plotW}
              height={Math.max(0, height - zeroY)}
            />
          </clipPath>
        </defs>

        {/* Grid and axes: hairlines, recessive. */}
        {yGrid.map((y) => (
          <g key={`y${y}`}>
            <line
              x1={margin.left}
              x2={width - margin.right}
              y1={sy(y)}
              y2={sy(y)}
              stroke="#f1f5f9"
              strokeWidth={1}
            />
            <text
              x={margin.left - 8}
              y={sy(y)}
              dy="0.32em"
              textAnchor="end"
              className="fill-slate-500 text-[11px] tabular-nums"
            >
              {dollars(y, 0)}
            </text>
          </g>
        ))}
        {xTicks.map((x) => (
          <text
            key={`x${x}`}
            x={sx(x)}
            y={height - 10}
            textAnchor="middle"
            className="fill-slate-500 text-[11px] tabular-nums"
          >
            {axisPrice(x)}
          </text>
        ))}

        {/* Profit above zero, loss below. */}
        <path
          d={area}
          fill={PROFIT}
          fillOpacity={0.12}
          clipPath={`url(#${clipId}-up)`}
        />
        <path
          d={area}
          fill={LOSS}
          fillOpacity={0.12}
          clipPath={`url(#${clipId}-down)`}
        />
        <line
          x1={margin.left}
          x2={width - margin.right}
          y1={zeroY}
          y2={zeroY}
          stroke="#94a3b8"
          strokeWidth={1}
        />
        <path
          d={line}
          fill="none"
          stroke={PROFIT}
          strokeWidth={2}
          strokeLinejoin="round"
          clipPath={`url(#${clipId}-up)`}
        />
        <path
          d={line}
          fill="none"
          stroke={LOSS}
          strokeWidth={2}
          strokeLinejoin="round"
          clipPath={`url(#${clipId}-down)`}
        />

        {/* The current price: a dashed reference line with its name and number. */}
        {spot !== null && spot >= lo && spot <= hi && (
          <g>
            <line
              x1={sx(spot)}
              x2={sx(spot)}
              y1={margin.top}
              y2={margin.top + plotH}
              stroke="#64748b"
              strokeWidth={1.5}
              strokeDasharray="6 4"
            />
            <text
              x={sx(spot) + (spotLabelEnd ? -4 : 4)}
              y={margin.top - 8}
              textAnchor={spotLabelEnd ? "end" : "start"}
              className="fill-slate-600 text-[11px] tabular-nums"
            >
              {spec.underlying} now {priceText(spot)}
            </text>
          </g>
        )}

        {summary.breakEvens
          .filter((x) => x >= lo && x <= hi)
          .map((x) => (
            <circle
              key={`be${x}`}
              cx={sx(x)}
              cy={zeroY}
              r={4.5}
              fill="#ffffff"
              stroke="#334155"
              strokeWidth={2}
            >
              <title>Break-even {priceText(x)}</title>
            </circle>
          ))}

        {now && now.x >= lo && now.x <= hi && (
          <circle
            cx={sx(now.x)}
            cy={sy(now.y)}
            r={5}
            fill="#0f172a"
            stroke="#ffffff"
            strokeWidth={2}
          >
            <title>Now: {signedDollars(now.y)}</title>
          </circle>
        )}

        {hover !== null && hoverValue !== null && (
          <g pointerEvents="none">
            <line
              x1={sx(hover)}
              x2={sx(hover)}
              y1={margin.top}
              y2={margin.top + plotH}
              stroke="#94a3b8"
              strokeWidth={1}
            />
            <circle
              cx={sx(hover)}
              cy={sy(hoverValue)}
              r={4.5}
              fill={hoverValue >= 0 ? PROFIT : LOSS}
              stroke="#ffffff"
              strokeWidth={2}
            />
          </g>
        )}
      </svg>

      {hover !== null && hoverValue !== null && (
        <div
          className="pointer-events-none absolute rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs shadow-md"
          style={{
            top: margin.top + 4,
            left: tipLeft,
            transform:
              tipLeft > width / 2
                ? "translateX(calc(-100% - 10px))"
                : "translateX(10px)",
          }}
          role="status"
        >
          <span className="block text-sm font-semibold tabular-nums text-slate-900">
            {signedDollars(hoverValue)}
          </span>
          <span className="block whitespace-nowrap text-slate-600">
            {hoverValue > 0 ? "profit" : hoverValue < 0 ? "loss" : "break-even"}{" "}
            if {spec.underlying} ends at {priceText(hover)}
          </span>
        </div>
      )}
    </div>
  );
}

/** Profit or loss at expiration for an order, a position or the ticket, with the current price of the underlying. */
export function PayoffDialog({
  account,
  spec,
  spot: knownSpot,
  onClose,
}: {
  account: TradierAccountKind;
  spec: PayoffSpec;
  spot: number | null;
  onClose: () => void;
}) {
  const [fetched, setFetched] = useState<{
    spot: number | null;
    error: string | null;
  } | null>(null);
  useEffect(() => {
    if (knownSpot !== null) return;
    let cancelled = false;
    void callApi<QuotesResponse>(
      withAccount(
        `/quotes?symbols=${encodeURIComponent(spec.underlying)}`,
        account,
      ),
    ).then((result) => {
      if (cancelled) return;
      if (!result.ok)
        setFetched({
          spot: null,
          error: `The current price of ${spec.underlying} could not be read: ${result.error}`,
        });
      else
        setFetched({
          spot:
            result.quotes.find((q) => q.symbol === spec.underlying)?.last ??
            null,
          error: null,
        });
    });
    return () => {
      cancelled = true;
    };
  }, [account, knownSpot, spec.underlying]);
  const spot = knownSpot ?? fetched?.spot ?? null;
  const loading = knownSpot === null && fetched === null;

  const summary = useMemo(() => payoffSummary(spec), [spec]);
  const [lo, hi] = payoffRange(summary, spot);
  const tableRows = [
    ...new Set([
      lo,
      ...summary.kinks,
      ...summary.breakEvens,
      ...(spot !== null ? [spot] : []),
      hi,
    ]),
  ]
    .filter((x) => x >= lo && x <= hi)
    .sort((a, b) => a - b);

  return (
    <Modal title={spec.title} account={account} busy={false} onClose={onClose}>
      <ul className="space-y-0.5 text-sm text-slate-700">
        {spec.legs.map((leg) => (
          <li key={leg.symbol}>
            <span
              className={`inline-block w-12 font-semibold ${leg.quantity < 0 ? "text-red-700" : "text-emerald-700"}`}
            >
              {leg.quantity < 0 ? "Short" : "Long"}
            </span>
            {Math.abs(leg.quantity)} × {contractLabel(leg.symbol)}
          </li>
        ))}
      </ul>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm sm:grid-cols-4">
        <div>
          <dt className="text-xs text-slate-500">
            {spec.cash >= 0 ? "Credit received" : "Debit paid"}
          </dt>
          <dd className="font-medium tabular-nums">
            {dollars(Math.abs(spec.cash))}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-slate-500">Max profit</dt>
          <dd className="font-medium tabular-nums">
            {summary.maxProfit === null
              ? "No limit"
              : signedDollars(summary.maxProfit)}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-slate-500">Max loss</dt>
          <dd className="font-medium tabular-nums">
            {summary.maxLoss === null
              ? "No limit"
              : signedDollars(summary.maxLoss)}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-slate-500">Break-even</dt>
          <dd className="font-medium tabular-nums">
            {summary.breakEvens.length === 0
              ? "—"
              : summary.breakEvens.map(priceText).join(", ")}
          </dd>
        </div>
      </dl>

      <PayoffPlot spec={spec} spot={spot} />
      <p className="text-xs text-slate-500">
        Profit or loss on the expiration day for each price of {spec.underlying}
        , from {spec.basis}. Hover over the chart (or focus it and use the arrow
        keys) to read any price.
        {loading ? ` Reading the current price of ${spec.underlying}…` : ""}
        {spec.nowPnl !== null && spot !== null
          ? ` The dark dot is the profit or loss now (${signedDollars(spec.nowPnl)}).`
          : ""}
      </p>
      {fetched?.error && (
        <p className="text-xs text-amber-800">{fetched.error}</p>
      )}

      <details className="text-sm">
        <summary className="cursor-pointer text-slate-600">Table</summary>
        <table className="mt-2 min-w-full text-sm">
          <thead>
            <tr>
              <th className="px-2 py-1 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                {spec.underlying} at expiry
              </th>
              <th className="px-2 py-1 text-right text-xs font-semibold uppercase tracking-wide text-slate-500">
                Profit / loss
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {tableRows.map((x) => (
              <tr key={x}>
                <td className="px-2 py-1 tabular-nums">
                  {priceText(x)}
                  {summary.breakEvens.includes(x)
                    ? " (break-even)"
                    : x === spot
                      ? " (now)"
                      : summary.kinks.includes(x)
                        ? " (strike)"
                        : ""}
                </td>
                <td className="px-2 py-1 text-right tabular-nums">
                  {signedDollars(payoffAt(spec, x))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>

      <div className="flex justify-end">
        <button type="button" className={smallButton} onClick={onClose}>
          Close
        </button>
      </div>
    </Modal>
  );
}
