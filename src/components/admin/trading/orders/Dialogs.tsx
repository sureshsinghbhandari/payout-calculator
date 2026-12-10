"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  contractLabel,
  editProblems,
  formatOrderPrice,
  heldWords,
  type OrderDuration,
  type Ticket,
} from "@/lib/tradier-orders";
import { FOREIGN_WARNING, type ActionResponse, type OrderRow, type PreviewResponse, type SubmitResponse } from "@/lib/tradier-orders-api";
import { callApi, dollars, input, label, liveButton, parseInput, smallButton } from "./client";

/** A modal on the native <dialog> (focus stays inside, Escape closes unless a request is in flight). */
function Modal({ title, busy, onClose, children }: { title: string; busy: boolean; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      className="m-auto w-[min(38rem,calc(100vw-2rem))] rounded-2xl border border-slate-200 bg-white p-0 text-slate-900 shadow-xl backdrop:bg-slate-900/50"
    >
      <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-3">
        <h2 id={titleId} className="text-base font-semibold">
          {title}
        </h2>
        <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-red-800">Live</span>
      </div>
      <div className="space-y-4 px-5 py-4">{children}</div>
    </dialog>
  );
}

function Alert({ tone, children }: { tone: "error" | "warn" | "ok"; children: React.ReactNode }) {
  const tones = {
    error: "border-red-200 bg-red-50 text-red-800",
    warn: "border-amber-200 bg-amber-50 text-amber-900",
    ok: "border-emerald-200 bg-emerald-50 text-emerald-900",
  };
  return (
    <div role={tone === "ok" ? "status" : "alert"} className={`rounded-xl border px-3 py-2 text-sm ${tones[tone]}`}>
      {children}
    </div>
  );
}

const LOST_CONNECTION =
  "The connection to this app's server dropped while sending, so whether Tradier received it is not known. Check Today's orders (this page's orders show there by their ext- tag) before sending anything again.";

function PreviewFigures({ preview }: { preview: PreviewResponse }) {
  if (!preview.preview) {
    return preview.previewRefused ? (
      <Alert tone="error">
        Tradier&apos;s dry run refused this order: {preview.previewError}. It would be refused for real too, so it cannot be sent as it is.
      </Alert>
    ) : (
      <Alert tone="warn">Tradier&apos;s dry run was not available ({preview.previewError}); the cost below is not shown.</Alert>
    );
  }
  const p = preview.preview;
  const items: [string, number | null][] = [
    ["Order cost", p.orderCost ?? p.cost],
    ["Commission", p.commission],
    ["Fees", p.fees],
    ["Option requirement", p.optionRequirement],
    ["Margin change", p.marginChange],
  ];
  return (
    <div>
      <p className={label}>Tradier dry run (nothing placed)</p>
      <dl className="mt-1 grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-3">
        {items
          .filter(([, value]) => value !== null)
          .map(([name, value]) => (
            <div key={name}>
              <dt className="text-xs text-slate-500">{name}</dt>
              <dd className="font-medium tabular-nums">{dollars(value)}</dd>
            </div>
          ))}
      </dl>
    </div>
  );
}

function Conflicts({ preview }: { preview: PreviewResponse }) {
  if (preview.conflicts.length === 0) return null;
  return (
    <Alert tone={preview.foreignBlocked ? "error" : "warn"}>
      <p className="font-semibold">The account already holds a contract in this order (Tradier nets positions per contract):</p>
      <ul className="mt-1 list-disc space-y-0.5 pl-5">
        {preview.conflicts.map((c) => (
          <li key={c.symbol}>
            {contractLabel(c.symbol)}: held {heldWords(c.held)}
            {c.own !== 0 ? ` (this page opened ${Math.abs(c.own)})` : " (none opened by this page)"}
            {c.reduces ? ` — this order would ${Math.abs(c.held) > c.quantity ? "reduce" : "close or flip"} it.` : "."}
          </li>
        ))}
      </ul>
      {preview.foreignBlocked && <p className="mt-2 font-semibold">{FOREIGN_WARNING}</p>}
    </Alert>
  );
}

type SubmitPhase =
  | { step: "previewing" }
  | { step: "preview-failed"; error: string }
  | { step: "ready"; preview: PreviewResponse }
  | { step: "sending"; preview: PreviewResponse }
  | { step: "done"; message: string }
  | { step: "failed"; preview: PreviewResponse; error: string; unknown: boolean };

/**
 * Place one ticket: Tradier's dry run first (cost, held contracts), then the
 * order spelled out, then one click on "Send LIVE order". The button is off
 * while the request is in flight; Tradier's own error text is shown.
 */
export function SubmitDialog({ ticket, onClose, onDone }: { ticket: Ticket; onClose: () => void; onDone: () => void }) {
  const [phase, setPhase] = useState<SubmitPhase>({ step: "previewing" });
  const [acknowledged, setAcknowledged] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void callApi<SubmitResponse>("/orders", { method: "POST", body: { ticket, preview: true } }).then((result) => {
      if (cancelled) return;
      if (!result.ok) setPhase({ step: "preview-failed", error: result.error });
      else if (result.mode === "preview") setPhase({ step: "ready", preview: result });
      else setPhase({ step: "preview-failed", error: "Unexpected reply." });
    });
    return () => {
      cancelled = true;
    };
  }, [ticket, attempt]);

  const send = async (preview: PreviewResponse) => {
    setPhase({ step: "sending", preview });
    const result = await callApi<SubmitResponse>("/orders", { method: "POST", body: { ticket, preview: false, acknowledgeForeign: acknowledged } });
    if (result.ok && result.mode === "placed") {
      setPhase({ step: "done", message: result.message });
    } else if (!result.ok) {
      const unknown = result.kind === "unknown" || result.kind === "network";
      setPhase({ step: "failed", preview, error: result.kind === "network" ? LOST_CONNECTION : result.error, unknown });
    }
    onDone();
  };

  const busy = phase.step === "sending";
  const preview = phase.step === "ready" || phase.step === "sending" || phase.step === "failed" ? phase.preview : null;
  const description = preview?.description;

  return (
    <Modal title="Confirm a LIVE order" busy={busy} onClose={onClose}>
      {phase.step === "previewing" && <p className="text-sm text-slate-600">Checking the order with Tradier (dry run, nothing is placed) and reading positions…</p>}
      {phase.step === "preview-failed" && (
        <>
          <Alert tone="error">{phase.error}</Alert>
          <div className="flex justify-end gap-2">
            <button type="button" className={smallButton} onClick={() => setAttempt((a) => a + 1)}>
              Check again
            </button>
            <button type="button" className={smallButton} onClick={onClose}>
              Close
            </button>
          </div>
        </>
      )}
      {description && <p className="text-base font-semibold leading-snug">{description}</p>}
      {preview && phase.step !== "done" && (
        <>
          <PreviewFigures preview={preview} />
          <Conflicts preview={preview} />
          {preview.foreignBlocked && (
            <label className="flex items-start gap-2 text-sm font-medium text-red-800">
              <input type="checkbox" className="mt-0.5" checked={acknowledged} disabled={busy} onChange={(e) => setAcknowledged(e.target.checked)} />
              I understand. Send it anyway.
            </label>
          )}
        </>
      )}
      {phase.step === "failed" && <Alert tone={phase.unknown ? "warn" : "error"}>{phase.error}</Alert>}
      {phase.step === "done" && <Alert tone="ok">{phase.message} It shows in Today&apos;s orders as this page&apos;s.</Alert>}
      {phase.step !== "previewing" && phase.step !== "preview-failed" && (
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={smallButton} disabled={busy} onClick={onClose}>
            {phase.step === "done" || phase.step === "failed" ? "Close" : "Cancel"}
          </button>
          {(phase.step === "ready" || phase.step === "sending") && (
            <button
              type="button"
              className={liveButton}
              disabled={busy || phase.preview.previewRefused || (phase.preview.foreignBlocked && !acknowledged)}
              onClick={() => void send(phase.preview)}
            >
              {busy ? "Sending…" : "Send LIVE order"}
            </button>
          )}
        </div>
      )}
    </Modal>
  );
}

type ActionPhase = { step: "idle" } | { step: "sending" } | { step: "done"; message: string } | { step: "failed"; error: string; unknown: boolean };

/** Change the price (or stop) and duration of one of this page's own single-leg limit / stop orders. */
export function EditDialog({ row, onClose, onDone }: { row: OrderRow; onClose: () => void; onDone: () => void }) {
  const { order } = row;
  const isStop = order.type === "stop";
  const current = isStop ? order.stop : order.price;
  const kind = order.class === "equity" ? "stock" : "option";
  const [priceText, setPriceText] = useState(current !== null ? formatOrderPrice(current, kind) : "");
  const [duration, setDuration] = useState<OrderDuration>(order.duration === "gtc" ? "gtc" : "day");
  const [phase, setPhase] = useState<ActionPhase>({ step: "idle" });
  const priceId = useId();
  const durationId = useId();

  const newPrice = parseInput(priceText);
  const problems = editProblems(order, { price: newPrice ?? NaN, duration });
  const busy = phase.step === "sending";
  const what = isStop ? "stop" : "limit price";

  const send = async () => {
    setPhase({ step: "sending" });
    const result = await callApi<ActionResponse>(`/orders/${encodeURIComponent(order.id)}`, { method: "PUT", body: { price: newPrice, duration } });
    if (result.ok) setPhase({ step: "done", message: result.message });
    else setPhase({ step: "failed", error: result.kind === "network" ? LOST_CONNECTION : result.error, unknown: result.kind === "unknown" || result.kind === "network" });
    onDone();
  };

  return (
    <Modal title={`Edit order ${order.id}`} busy={busy} onClose={onClose}>
      <p className="text-sm text-slate-700">
        {row.label}: {order.side?.replace(/_/g, " ")} {order.quantity} ({order.type}). Tradier changes the price (or stop) and duration of a working
        order, not its quantity.
      </p>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor={priceId} className={label}>
            New {what}
          </label>
          <input id={priceId} className={`${input} mt-1`} inputMode="decimal" value={priceText} disabled={busy || phase.step === "done"} onChange={(e) => setPriceText(e.target.value)} />
        </div>
        <div>
          <label htmlFor={durationId} className={label}>
            Duration
          </label>
          <select id={durationId} className={`${input} mt-1`} value={duration} disabled={busy || phase.step === "done"} onChange={(e) => setDuration(e.target.value as OrderDuration)}>
            <option value="day">Day</option>
            <option value="gtc">GTC</option>
          </select>
        </div>
      </div>
      {problems.length === 0 && phase.step !== "done" && (
        <p className="text-base font-semibold leading-snug">
          Send a real change to your LIVE account: order {order.id} ({row.label}) {what} {current !== null ? dollars(current) : "—"} → {dollars(newPrice)},{" "}
          {duration.toUpperCase()}?
        </p>
      )}
      {problems.length > 0 && phase.step === "idle" && <Alert tone="warn">{problems.join(" ")}</Alert>}
      {phase.step === "failed" && <Alert tone={phase.unknown ? "warn" : "error"}>{phase.error}</Alert>}
      {phase.step === "done" && <Alert tone="ok">{phase.message}</Alert>}
      <div className="flex justify-end gap-2">
        <button type="button" className={smallButton} disabled={busy} onClick={onClose}>
          {phase.step === "done" || phase.step === "failed" ? "Close" : "Cancel"}
        </button>
        {(phase.step === "idle" || phase.step === "sending") && (
          <button type="button" className={liveButton} disabled={busy || problems.length > 0} onClick={() => void send()}>
            {busy ? "Sending…" : "Send LIVE change"}
          </button>
        )}
      </div>
    </Modal>
  );
}

/** Cancel one of this page's own working orders (a bracket's legs go with it). */
export function CancelDialog({ row, onClose, onDone }: { row: OrderRow; onClose: () => void; onDone: () => void }) {
  const { order } = row;
  const [phase, setPhase] = useState<ActionPhase>({ step: "idle" });
  const busy = phase.step === "sending";

  const send = async () => {
    setPhase({ step: "sending" });
    const result = await callApi<ActionResponse>(`/orders/${encodeURIComponent(order.id)}`, { method: "DELETE" });
    if (result.ok) setPhase({ step: "done", message: result.message });
    else setPhase({ step: "failed", error: result.kind === "network" ? LOST_CONNECTION : result.error, unknown: result.kind === "unknown" || result.kind === "network" });
    onDone();
  };

  return (
    <Modal title={`Cancel order ${order.id}`} busy={busy} onClose={onClose}>
      {phase.step !== "done" && (
        <p className="text-base font-semibold leading-snug">
          Cancel order {order.id} on your LIVE account: {row.label}
          {order.legs.length > 0 ? ` (the whole ticket: all ${order.legs.length} legs)` : ""}?
        </p>
      )}
      {phase.step === "failed" && <Alert tone={phase.unknown ? "warn" : "error"}>{phase.error}</Alert>}
      {phase.step === "done" && <Alert tone="ok">{phase.message}</Alert>}
      <div className="flex justify-end gap-2">
        <button type="button" className={smallButton} disabled={busy} onClick={onClose}>
          {phase.step === "idle" ? "Keep it" : "Close"}
        </button>
        {(phase.step === "idle" || phase.step === "sending") && (
          <button type="button" className={liveButton} disabled={busy} onClick={() => void send()}>
            {busy ? "Cancelling…" : "Cancel LIVE order"}
          </button>
        )}
      </div>
    </Modal>
  );
}
