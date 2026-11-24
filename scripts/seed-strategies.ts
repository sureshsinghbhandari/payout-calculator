/**
 * Loads the starting Strategy Tracker rows (the US strategies shared so far).
 *
 *   npm run seed:strategies -- <local|preview|production>            loads them if the tracker is empty
 *   npm run seed:strategies -- <local|preview|production> --replace  replaces whatever is saved
 *
 * Needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local.
 * The India Strategy column starts empty for every row.
 */
import { get, put } from "../src/lib/server/object-store";
import { parseStrategyRows, type StoredStrategies } from "../src/lib/strategy-tracker";

const env = process.argv[2];
const replace = process.argv.includes("--replace");
if (env !== "local" && env !== "preview" && env !== "production") {
  console.error("Usage: npm run seed:strategies -- <local|preview|production> [--replace]");
  process.exit(1);
}
if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
  console.error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in .env.local.");
  process.exit(1);
}

const path = env === "production" ? "config/strategy-tracker.json" : `config/${env}/strategy-tracker.json`;

// [email, US strategy]
const US: [string, string][] = [
  ["sureshsinghbhandari@gmail.com", "Money Making"],
  ["govindsinghbhandari555@gmail.com", ""],
  ["alkarawat0209@gmail.com", ""],
  ["akurawat24@gmail.com", "Anish ReEntry With Added Leg - SPX (Deployed in US - Need to be check)"],
  ["sureshalkabhandari@gmail.com", "HA Daily Trend EMA34 OC Selling V2.1"],
  ["atdholu@gmail.com", "BY ASHWIN - ORB SELLING - SPX v1_30min"],
  ["deliveryKroger@gmail.com", ""],
  ["carmichaeldrive005@gmail.com", "Simulator - Wynn (SPX iron condor)"],
  ["230carmichaeldrive@gmail.com", "SPX MONEY MAKING 2k  by  carmichael driveno"],
  ["jeremy12roger@gmail.com", "EMA 9 21 RSI SPX ITM2 Options Buying v2"],
];

async function main() {
  const existing = await get(path, { access: "private", useCache: false });
  if (existing && !replace) {
    console.error(`The ${env} Strategy Tracker already has saved data. Use --replace to overwrite it.`);
    process.exit(1);
  }
  const parsed = parseStrategyRows(US.map(([email, usStrategy]) => ({ email, indiaStrategy: "", usStrategy })));
  if (!parsed.ok) throw new Error(parsed.error);
  const body: StoredStrategies = { rows: parsed.rows, savedAt: new Date().toISOString(), savedBy: "Seed" };
  await put(path, JSON.stringify(body, null, 2), {
    access: "private",
    addRandomSuffix: false,
    contentType: "application/json",
    allowOverwrite: true,
  });
  console.log(`Loaded ${parsed.rows.length} rows into the ${env} Strategy Tracker (${path}).`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
