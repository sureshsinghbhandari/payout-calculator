/**
 * Strategy Tracker: one row per account email with free-text notes on the India
 * and US strategies it runs. Shared types and pure helpers; storage is in
 * `server/strategy-tracker-store.ts`.
 */

export interface StrategyRow {
  id: string;
  /** Plain text: not validated as an address, so notes such as "to be created" are fine. */
  email: string;
  indiaStrategy: string;
  usStrategy: string;
}

export const STRATEGY_LIMITS = { maxRows: 200, email: 254, strategy: 5_000 } as const;

export type StrategyParseResult = { ok: true; rows: StrategyRow[] } | { ok: false; error: string };

const asText = (value: unknown): string => (typeof value === "string" ? value : "");

export function newStrategyId(): string {
  return `str_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
}

export function blankStrategyRow(): StrategyRow {
  return { id: newStrategyId(), email: "", indiaStrategy: "", usStrategy: "" };
}

/** Validates rows from the browser or storage. Row order is kept; ids are made if missing or repeated. */
export function parseStrategyRows(input: unknown): StrategyParseResult {
  if (!Array.isArray(input)) return { ok: false, error: "The strategies are not a list." };
  if (input.length > STRATEGY_LIMITS.maxRows) {
    return { ok: false, error: `Keep at most ${STRATEGY_LIMITS.maxRows} rows.` };
  }
  const seen = new Set<string>();
  const rows: StrategyRow[] = [];
  for (const [index, item] of input.entries()) {
    const raw = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    const row = {
      email: asText(raw.email).trim(),
      indiaStrategy: asText(raw.indiaStrategy),
      usStrategy: asText(raw.usStrategy),
    };
    if (row.email.length > STRATEGY_LIMITS.email) {
      return { ok: false, error: `Row ${index + 1}: the email is longer than ${STRATEGY_LIMITS.email} characters.` };
    }
    if (row.indiaStrategy.length > STRATEGY_LIMITS.strategy || row.usStrategy.length > STRATEGY_LIMITS.strategy) {
      return { ok: false, error: `Row ${index + 1}: a strategy is longer than ${STRATEGY_LIMITS.strategy} characters.` };
    }
    let id = asText(raw.id).slice(0, 64);
    if (!id || seen.has(id)) id = newStrategyId();
    seen.add(id);
    rows.push({ id, ...row });
  }
  return { ok: true, rows };
}

export interface StoredStrategies {
  rows: StrategyRow[];
  /** ISO timestamp of the last save, or null while nothing was saved. */
  savedAt: string | null;
  savedBy: string | null;
}

export function emptyStoredStrategies(): StoredStrategies {
  return { rows: [], savedAt: null, savedBy: null };
}

/** Reads the stored document. Throws when it is not valid, so bad data is never shown as good. */
export function parseStoredStrategies(text: string): StoredStrategies {
  const data = JSON.parse(text) as Record<string, unknown>;
  const parsed = parseStrategyRows(data?.rows);
  if (!parsed.ok) throw new Error(parsed.error);
  return {
    rows: parsed.rows,
    savedAt: typeof data.savedAt === "string" ? data.savedAt : null,
    savedBy: typeof data.savedBy === "string" ? data.savedBy : null,
  };
}
