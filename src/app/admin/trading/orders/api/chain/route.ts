import { connection, type NextRequest } from "next/server";
import { chainInfo, cleanDate, cleanSymbol, guardRequest, respond } from "@/lib/server/tradier-orders-service";

/** GET /admin/trading/orders/api/chain?account=paper|live&symbol=SPX&expiration=YYYY-MM-DD: one expiration's chain (both sides, with greeks) and the spot (Master Admin). */
export async function GET(request: NextRequest) {
  await connection();
  const guard = await guardRequest(request, { mutation: false });
  if ("response" in guard) return guard.response;
  const symbol = cleanSymbol(request.nextUrl.searchParams.get("symbol"));
  const expiration = cleanDate(request.nextUrl.searchParams.get("expiration"));
  if (!symbol || !expiration) return respond({ status: 400, body: { ok: false, error: "A symbol and an expiration are needed." } });
  return respond(await chainInfo(guard.account, symbol, expiration));
}
