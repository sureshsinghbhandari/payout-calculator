import "server-only";
import { StoreConflictError, StoreError, get, isObjectStoreConfigured, put } from "./object-store";
import { APP_ENV, IS_PRODUCTION_DATA } from "./app-env";
import { emptyStoredStrategies, parseStoredStrategies, type StoredStrategies, type StrategyRow } from "../strategy-tracker";

/**
 * The Strategy Tracker is one private JSON document in Supabase (table
 * `kv_documents`), so it needs no extra table and works on every host.
 * Production has one document; preview and local runs get their own.
 */
export const STRATEGY_TRACKER_PATH = IS_PRODUCTION_DATA
  ? "config/strategy-tracker.json"
  : `config/${APP_ENV}/strategy-tracker.json`;

export function isStrategyStorageConfigured(): boolean {
  return isObjectStoreConfigured();
}

export interface StrategyRead {
  stored: StoredStrategies;
  /** Version of the saved document, or null when nothing is saved yet. */
  version: string | null;
  /** True when a document exists but cannot be read; saving then replaces it. */
  invalid: boolean;
}

export async function readStrategies(): Promise<StrategyRead> {
  if (!isStrategyStorageConfigured()) return { stored: emptyStoredStrategies(), version: null, invalid: false };
  const result = await get(STRATEGY_TRACKER_PATH, { access: "private", useCache: false });
  if (!result) return { stored: emptyStoredStrategies(), version: null, invalid: false };
  const text = await new Response(result.stream).text();
  try {
    return { stored: parseStoredStrategies(text), version: result.blob.etag, invalid: false };
  } catch (error) {
    console.error("Stored strategy tracker could not be parsed", error);
    return { stored: emptyStoredStrategies(), version: result.blob.etag, invalid: true };
  }
}

export type SaveStrategiesResult = { ok: true; version: string } | { ok: false; reason: "conflict" };

/**
 * Saves the whole list. `expectedVersion` is the version the admin was looking at
 * (null when nothing was saved yet); if someone saved in between, nothing is
 * written and the caller asks the admin to reload.
 */
export async function saveStrategies(
  rows: StrategyRow[],
  savedBy: string,
  expectedVersion: string | null,
): Promise<SaveStrategiesResult> {
  const body: StoredStrategies = { rows, savedAt: new Date().toISOString(), savedBy };
  try {
    await put(STRATEGY_TRACKER_PATH, JSON.stringify(body, null, 2), {
      access: "private",
      addRandomSuffix: false,
      contentType: "application/json",
      ...(expectedVersion ? { allowOverwrite: true, ifMatch: expectedVersion } : { allowOverwrite: false }),
    });
  } catch (error) {
    if (error instanceof StoreConflictError) return { ok: false, reason: "conflict" };
    throw error instanceof StoreError ? error : new StoreError("Saving the strategy tracker failed.");
  }
  const after = await get(STRATEGY_TRACKER_PATH, { access: "private", useCache: false });
  return { ok: true, version: after?.blob.etag ?? "" };
}
