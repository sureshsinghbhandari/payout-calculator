"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { closeTickets, type CloseLeg, type Ticket, type TradierAccountKind } from "@/lib/tradier-orders";
import type { ApiFailure } from "@/lib/tradier-orders-api";

/**
 * Browser side of the Trading orders page: calls this app's own routes only
 * (never Tradier, never with a token), and polls them politely.
 */

export const API = "/admin/trading/orders/api";

/** A route path with the account it is for (every route needs one; there is no default). */
export function withAccount(path: string, account: TradierAccountKind): string {
  return `${path}${path.includes("?") ? "&" : "?"}account=${account}`;
}

/** GET or send JSON to one of this app's routes. Any failure comes back as ApiFailure, never as a throw. */
export async function callApi<T extends { ok: true }>(path: string, init?: { method?: string; body?: unknown }): Promise<T | ApiFailure> {
  let response: Response;
  try {
    response = await fetch(`${API}${path}`, {
      method: init?.method ?? "GET",
      cache: "no-store",
      headers: init?.body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
  } catch {
    return { ok: false, kind: "network", error: "Could not reach this app's server. Check the connection." };
  }
  try {
    const body = (await response.json()) as T | ApiFailure;
    if (body && typeof body === "object" && "ok" in body) return body;
  } catch {
    // fall through
  }
  return { ok: false, kind: "network", error: `Unexpected reply from this app's server (status ${response.status}).` };
}

export type PollOutcome<T> = { ok: true; value: T; retryAfterMs?: number | null } | { ok: false; error: string; retryAfterMs?: number | null };

export interface PollState<T> {
  data: T | null;
  /** The last read failed: `data` is the last good one, shown as stale. */
  error: string | null;
  loading: boolean;
  at: number | null;
  /** Reads now (unless a read is already in flight) and resolves with the data afterwards. */
  refresh: () => Promise<T | null>;
}

/**
 * Polls `fetcher` every `intervalMs` while the browser tab is visible, one
 * request at a time, backing off (growing, up to a minute) after a rate limit
 * or a failure. A failed read keeps the last good data (marked stale by
 * `error`). A new `key` starts over with no data; a null key stops polling.
 */
export function usePoll<T>(key: string | null, fetcher: () => Promise<PollOutcome<T>>, intervalMs: number): PollState<T> {
  const [state, setState] = useState<{ key: string | null; data: T | null; error: string | null; loading: boolean; at: number | null }>({
    key,
    data: null,
    error: null,
    loading: key !== null,
    at: null,
  });
  const fetcherRef = useRef(fetcher);
  useEffect(() => {
    fetcherRef.current = fetcher;
  });
  const runRef = useRef<() => Promise<T | null>>(async () => null);

  useEffect(() => {
    // A new key shows no data until its first read (see `current` below).
    if (key === null) {
      runRef.current = async () => null;
      return;
    }
    let cancelled = false;
    let timer: number | undefined;
    let inFlight: Promise<T | null> | null = null;
    let delay = intervalMs;
    let lastRun = 0;
    let latest: T | null = null;

    const schedule = (ms: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(tick, ms);
    };
    const run = (): Promise<T | null> => {
      if (inFlight) return inFlight;
      lastRun = Date.now();
      inFlight = (async () => {
        const outcome = await fetcherRef.current();
        if (cancelled) return latest;
        if (outcome.ok) {
          latest = outcome.value;
          delay = Math.max(intervalMs, outcome.retryAfterMs ?? 0);
          setState({ key, data: outcome.value, error: null, loading: false, at: Date.now() });
        } else {
          delay = Math.min(Math.max(delay * 2, intervalMs * 2, outcome.retryAfterMs ?? 0), 60_000);
          setState((s) => ({ ...s, error: outcome.error, loading: false }));
        }
        return latest;
      })();
      void inFlight.finally(() => {
        inFlight = null;
        if (!cancelled) schedule(delay);
      });
      return inFlight;
    };
    function tick() {
      if (document.visibilityState === "visible") void run();
      // Hidden: no request; the visibility handler catches up when the tab is shown again.
    }
    const onVisibility = () => {
      if (document.visibilityState === "visible" && Date.now() - lastRun >= delay) {
        window.clearTimeout(timer);
        void run();
      }
    };

    runRef.current = run;
    void run();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [key, intervalMs]);

  const refresh = useCallback(() => runRef.current(), []);
  const current = state.key === key ? state : { data: null, error: null, loading: key !== null, at: null };
  return { data: current.data, error: current.error, loading: current.loading, at: current.at, refresh };
}

/** Saved choices of the page (per browser). */
export interface SavedChoices {
  view: "options" | "stocks";
  symbols: string[];
  symbol: string;
  expiration: string | null;
  right: "call" | "put";
  ticket: "single" | "spread";
}

export const DEFAULT_CHOICES: SavedChoices = {
  view: "options",
  symbols: ["SPX", "SPY", "QQQ", "NDX", "RUT"],
  symbol: "SPX",
  expiration: null,
  right: "call",
  ticket: "single",
};

const STORAGE_KEY = "trading-orders:v1";
const CHOICES_CHANGED = "trading-orders-choices-changed";
// Kept in memory too, so choices still apply when the browser blocks storage.
let rememberedChoices = "";

function subscribeChoices(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  window.addEventListener(CHOICES_CHANGED, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHOICES_CHANGED, onChange);
  };
}

function readChoicesRaw(): string {
  try {
    return window.localStorage.getItem(STORAGE_KEY) ?? rememberedChoices;
  } catch {
    return rememberedChoices;
  }
}

export function parseChoices(text: string): SavedChoices {
  try {
    const raw = JSON.parse(text || "null") as Partial<SavedChoices> | null;
    if (!raw || typeof raw !== "object") return DEFAULT_CHOICES;
    const symbols = Array.isArray(raw.symbols) ? raw.symbols.filter((s) => typeof s === "string" && /^[A-Z][A-Z0-9./-]{0,9}$/.test(s)).slice(0, 30) : [];
    const list = symbols.length > 0 ? symbols : DEFAULT_CHOICES.symbols;
    return {
      view: raw.view === "stocks" ? "stocks" : "options",
      symbols: list,
      symbol: typeof raw.symbol === "string" && list.includes(raw.symbol) ? raw.symbol : list[0],
      expiration: typeof raw.expiration === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.expiration) ? raw.expiration : null,
      right: raw.right === "put" ? "put" : "call",
      ticket: raw.ticket === "spread" ? "spread" : "single",
    };
  } catch {
    return DEFAULT_CHOICES;
  }
}

/** The page's remembered choices (this browser) and a setter. The server and first render use the defaults. */
export function useChoices(): [SavedChoices, (patch: Partial<SavedChoices>) => void] {
  const raw = useSyncExternalStore(subscribeChoices, readChoicesRaw, () => "");
  const choices = useMemo(() => parseChoices(raw), [raw]);
  const update = useCallback((patch: Partial<SavedChoices>) => {
    rememberedChoices = JSON.stringify({ ...parseChoices(readChoicesRaw()), ...patch });
    try {
      window.localStorage.setItem(STORAGE_KEY, rememberedChoices);
    } catch {
      // Not kept for later visits; still applies until the page is closed.
    }
    window.dispatchEvent(new Event(CHOICES_CHANGED));
  }, []);
  return [choices, update];
}

// ---------------------------------------------------------------- Closing

/** One order that closes something, and what it is shown as. */
export interface CloseItem {
  title: string;
  ticket: Ticket;
}

/** The orders that close these legs: one when they can go together (a spread), else one each. */
export function closeItems(title: string, legs: CloseLeg[]): CloseItem[] {
  return closeTickets(legs).map((ticket) => ({ title, ticket }));
}

// ---------------------------------------------------------------- Formatting

export function price(value: number | null | undefined, digits = 2): string {
  return value === null || value === undefined || !Number.isFinite(value) ? "—" : value.toFixed(digits);
}

export function dollars(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const text = Math.abs(value).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return `${value < 0 ? "-" : ""}$${text}`;
}

export function signedDollars(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return value > 0 ? `+${dollars(value, digits)}` : dollars(value, digits);
}

export function pnlTone(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value) || value === 0) return "text-slate-700";
  return value > 0 ? "text-emerald-700" : "text-red-700";
}

const timeFormatter = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", second: "2-digit", timeZone: "America/New_York" });

/** An ISO time as Eastern clock time, e.g. "3:04:17 PM". */
export function clock(iso: string | number | null | undefined): string {
  if (iso === null || iso === undefined) return "—";
  const ms = typeof iso === "number" ? iso : Date.parse(iso);
  return Number.isNaN(ms) ? "—" : timeFormatter.format(new Date(ms));
}

/** A number typed into a field, or null when it is empty or not a number. */
export function parseInput(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

// ---------------------------------------------------------------- Shared classes

export const card = "rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5";
export const label = "block text-xs font-semibold uppercase tracking-wide text-slate-500";
export const input =
  "w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-700/30 disabled:bg-slate-100";
export const smallButton =
  "rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 disabled:cursor-not-allowed disabled:opacity-50";
export const primaryButton =
  "rounded-lg bg-blue-900 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-950 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50";
export const liveButton =
  "rounded-lg bg-red-700 px-3 py-2 text-sm font-semibold text-white hover:bg-red-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-700 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50";

/** The confirm button of a dialog: red on the LIVE account, blue on paper. */
export function confirmButton(account: TradierAccountKind): string {
  return account === "live" ? liveButton : primaryButton;
}

/** "LIVE" or "paper", for button and sentence text. */
export function accountWord(account: TradierAccountKind): string {
  return account === "live" ? "LIVE" : "paper";
}

export function toggle(active: boolean): string {
  return `rounded-full border px-3 py-1 text-xs font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 ${
    active ? "border-blue-900 bg-blue-900 text-white" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
  }`;
}
