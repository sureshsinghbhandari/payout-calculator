import { connection, type NextRequest } from "next/server";
import { cleanSymbol, guardRequest, marketInfo, respond } from "@/lib/server/tradier-orders-service";

/** GET /admin/trading/orders/api/market?account=paper|live&symbol=SPX: the symbol's option expirations and its quote (Master Admin). */
export async function GET(request: NextRequest) {
  await connection();
  const guard = await guardRequest(request, { mutation: false });
  if ("response" in guard) return guard.response;
  const symbol = cleanSymbol(request.nextUrl.searchParams.get("symbol"));
  if (!symbol) return respond({ status: 400, body: { ok: false, error: "Enter a valid symbol." } });
  return respond(await marketInfo(guard.account, symbol));
}
