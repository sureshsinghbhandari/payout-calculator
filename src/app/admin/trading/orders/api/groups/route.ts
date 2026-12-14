import { connection, type NextRequest } from "next/server";
import { groupOwnOrders, guardRequest, respond } from "@/lib/server/tradier-orders-service";

/** Room to read the account and then make or remove several groups one by one. */
export const maxDuration = 60;

/**
 * POST /admin/trading/orders/api/groups?account=paper   (no body)
 * Makes Tradier's own position groups match this page's open orders: one per
 * order, and this page's groups for closed orders are removed. Paper account
 * only for now. Never changes an order or a position (Master Admin).
 */
export async function POST(request: NextRequest) {
  await connection();
  const guard = await guardRequest(request, { mutation: true });
  if ("response" in guard) return guard.response;
  return respond(await groupOwnOrders(guard.account, guard.admin));
}
