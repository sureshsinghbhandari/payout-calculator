import { connection, type NextRequest } from "next/server";
import { isOptionSymbol } from "@/lib/tradier-orders";
import { cleanSymbol, guardRequest, quotesInfo, respond } from "@/lib/server/tradier-orders-service";

/** GET /admin/trading/orders/api/quotes?account=paper|live&symbols=AAPL,SPY: quotes for up to 20 stocks, indexes or OCC option symbols (Master Admin). */
export async function GET(request: NextRequest) {
  await connection();
  const guard = await guardRequest(request, { mutation: false });
  if ("response" in guard) return guard.response;
  const raw = (request.nextUrl.searchParams.get("symbols") ?? "").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);
  const symbols = raw.filter((s) => isOptionSymbol(s) || cleanSymbol(s) !== null);
  if (symbols.length === 0 || symbols.length !== raw.length || symbols.length > 20) {
    return respond({ status: 400, body: { ok: false, error: "Enter between 1 and 20 valid symbols." } });
  }
  return respond(await quotesInfo(guard.account, symbols));
}
