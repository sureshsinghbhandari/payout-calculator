import { connection, type NextRequest } from "next/server";
import { accountSnapshot, guardRequest, respond } from "@/lib/server/tradier-orders-service";

/**
 * GET /admin/trading/orders/api/account?account=paper|live[&balances=1]: positions (with marks,
 * P/L and which ones this page opened), today's orders (marked own / other),
 * this page's attempts not on Tradier's list, and with balances=1 the option
 * buying power. Each part says on its own whether it could be read (Master Admin).
 */
export async function GET(request: NextRequest) {
  await connection();
  const guard = await guardRequest(request, { mutation: false });
  if ("response" in guard) return guard.response;
  return respond(await accountSnapshot(guard.account, { withBalances: request.nextUrl.searchParams.get("balances") === "1" }));
}
