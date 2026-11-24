"use client";

import { useActionState, useState } from "react";
import { saveStrategiesAction, type SaveStrategiesState } from "@/app/admin/strategy-tracker/actions";
import { blankStrategyRow, STRATEGY_LIMITS, type StrategyRow } from "@/lib/strategy-tracker";

const fieldClass =
  "block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-700/30";
const labelClass = "mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500";
const primaryButton =
  "inline-flex items-center gap-2 rounded-lg bg-blue-900 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-blue-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 focus-visible:ring-offset-2 disabled:cursor-wait disabled:opacity-60";
const secondaryButton =
  "inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-700";

/**
 * The Strategy Tracker list: per row an email (text field), the India strategy and
 * the US strategy (text areas). Edit freely, then Save stores the whole list.
 */
export function StrategyTrackerEditor({
  initialRows,
  initialVersion,
  storageConfigured,
}: {
  initialRows: StrategyRow[];
  initialVersion: string | null;
  storageConfigured: boolean;
}) {
  const [rows, setRows] = useState<StrategyRow[]>(initialRows);
  const [version, setVersion] = useState<string | null>(initialVersion);
  const [dirty, setDirty] = useState(false);
  const [state, formAction, pending] = useActionState<SaveStrategiesState, FormData>(
    async (prev, formData) => {
      const next = await saveStrategiesAction(prev, formData);
      if (next.status === "saved") {
        setVersion(next.version ?? null);
        setDirty(false);
      }
      return next;
    },
    { status: "idle" },
  );

  const update = (id: string, patch: Partial<StrategyRow>) => {
    setRows((current) => current.map((r) => (r.id === id ? { ...r, ...patch } : r)));
    setDirty(true);
  };
  const remove = (id: string) => {
    setRows((current) => current.filter((r) => r.id !== id));
    setDirty(true);
  };
  const add = () => {
    setRows((current) => [...current, blankStrategyRow()]);
    setDirty(true);
  };

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="rows" value={JSON.stringify(rows)} />
      <input type="hidden" name="version" value={version ?? ""} />

      {!storageConfigured && (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          Storage is not connected, so changes cannot be saved.
        </p>
      )}

      <div className="hidden gap-4 px-5 text-xs font-semibold uppercase tracking-wide text-slate-500 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,1.3fr)_auto]">
        <span>Email</span>
        <span>India Strategy</span>
        <span>US Strategy</span>
        <span className="w-16" />
      </div>

      {rows.length === 0 && (
        <p className="rounded-xl border border-dashed border-slate-300 bg-white px-5 py-8 text-center text-sm text-slate-600">
          No rows yet. Select Add row to start.
        </p>
      )}

      <ul className="space-y-3">
        {rows.map((row, index) => (
          <li
            key={row.id}
            className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,1.3fr)_auto] lg:items-start"
          >
            <div>
              <label htmlFor={`email-${row.id}`} className={`${labelClass} lg:sr-only`}>
                Email
              </label>
              <input
                id={`email-${row.id}`}
                type="text"
                value={row.email}
                maxLength={STRATEGY_LIMITS.email}
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => update(row.id, { email: e.target.value })}
                className={fieldClass}
              />
            </div>
            <div>
              <label htmlFor={`india-${row.id}`} className={`${labelClass} lg:sr-only`}>
                India Strategy
              </label>
              <textarea
                id={`india-${row.id}`}
                rows={3}
                value={row.indiaStrategy}
                maxLength={STRATEGY_LIMITS.strategy}
                onChange={(e) => update(row.id, { indiaStrategy: e.target.value })}
                className={fieldClass}
              />
            </div>
            <div>
              <label htmlFor={`us-${row.id}`} className={`${labelClass} lg:sr-only`}>
                US Strategy
              </label>
              <textarea
                id={`us-${row.id}`}
                rows={3}
                value={row.usStrategy}
                maxLength={STRATEGY_LIMITS.strategy}
                onChange={(e) => update(row.id, { usStrategy: e.target.value })}
                className={fieldClass}
              />
            </div>
            <button
              type="button"
              onClick={() => remove(row.id)}
              aria-label={`Remove row ${index + 1}${row.email ? ` (${row.email})` : ""}`}
              className="justify-self-start rounded-lg px-3 py-2 text-sm font-semibold text-red-700 hover:bg-red-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-600 lg:w-16 lg:justify-self-end"
            >
              Remove
            </button>
          </li>
        ))}
      </ul>

      <div className="sticky bottom-0 -mx-4 flex flex-wrap items-center gap-3 border-t border-slate-200 bg-white/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
        <button type="button" onClick={add} className={secondaryButton}>
          Add row
        </button>
        <button type="submit" disabled={pending || !storageConfigured} className={primaryButton}>
          {pending ? "Saving…" : "Save"}
        </button>
        {state.status === "error" && (
          <p role="alert" className="text-sm font-medium text-red-700">
            {state.message}
          </p>
        )}
        {state.status === "saved" && !dirty && (
          <p role="status" className="text-sm font-medium text-emerald-700">
            Saved.
          </p>
        )}
        {dirty && state.status !== "error" && <p className="text-sm text-slate-600">You have unsaved changes.</p>}
      </div>
    </form>
  );
}
