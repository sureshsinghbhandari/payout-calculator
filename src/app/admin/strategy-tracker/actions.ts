"use server";

import { requireAdminPermission } from "@/lib/server/auth";
import { isStrategyStorageConfigured, saveStrategies } from "@/lib/server/strategy-tracker-store";
import { parseStrategyRows, type StrategyRow } from "@/lib/strategy-tracker";

export interface SaveStrategiesState {
  status: "idle" | "saved" | "error";
  message?: string;
  /** What the editor shows after a save (ids are filled in). */
  rows?: StrategyRow[];
  version?: string | null;
}

/** Saves the Strategy Tracker list (Master Admin). The form sends the rows as JSON plus the version it started from. */
export async function saveStrategiesAction(_prev: SaveStrategiesState, formData: FormData): Promise<SaveStrategiesState> {
  const user = await requireAdminPermission("strategies.manage");
  if (!user) return { status: "error", message: "You do not have access to the Strategy Tracker, or your session has ended." };
  if (!isStrategyStorageConfigured()) {
    return { status: "error", message: "Storage is not connected, so the Strategy Tracker cannot be saved." };
  }

  const rowsText = formData.get("rows");
  const versionText = formData.get("version");
  if (typeof rowsText !== "string" || rowsText.length > 4_000_000) {
    return { status: "error", message: "The strategies could not be read." };
  }
  let json: unknown;
  try {
    json = JSON.parse(rowsText);
  } catch {
    return { status: "error", message: "The strategies could not be read." };
  }
  const parsed = parseStrategyRows(json);
  if (!parsed.ok) return { status: "error", message: parsed.error };

  try {
    const result = await saveStrategies(parsed.rows, user.name, typeof versionText === "string" && versionText ? versionText : null);
    if (!result.ok) {
      return {
        status: "error",
        message: "Someone else saved the Strategy Tracker in the meantime. Reload the page to see their changes, then make yours again.",
      };
    }
    return { status: "saved", message: "Saved.", rows: parsed.rows, version: result.version };
  } catch (error) {
    console.error("Saving the strategy tracker failed", error);
    return { status: "error", message: "The Strategy Tracker could not be saved. Please try again." };
  }
}
