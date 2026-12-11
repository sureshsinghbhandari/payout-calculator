import { connection, type NextRequest } from "next/server";
import type { OrderDuration } from "@/lib/tradier-orders";
import { cancelOwnOrder, editOrder, guardRequest, respond } from "@/lib/server/tradier-orders-service";

/** Room for the whole sequence: read positions and the log, write the intent, send, look up a lost reply. */
export const maxDuration = 60;

/**
 * PUT /admin/trading/orders/api/orders/<id>?account=paper|live   body: { price, duration }: change the price (or stop) and duration of one of
 * this page's own single-leg limit / stop orders (never its quantity).
 * DELETE /admin/trading/orders/api/orders/<id>?account=paper|live: cancel one of this page's own working orders (a bracket's legs go with it).
 * Orders this page did not place are refused here, whatever the page shows (Master Admin).
 */
export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  await connection();
  const guard = await guardRequest(request, { mutation: true });
  if ("response" in guard) return guard.response;
  const { id } = await params;
  let body: { price?: unknown; duration?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return respond({ status: 400, body: { ok: false, error: "Invalid request." } });
  }
  return respond(await editOrder(guard.account, guard.admin, id, { price: Number(body?.price), duration: body?.duration as OrderDuration }));
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  await connection();
  const guard = await guardRequest(request, { mutation: true });
  if ("response" in guard) return guard.response;
  const { id } = await params;
  return respond(await cancelOwnOrder(guard.account, guard.admin, id));
}
