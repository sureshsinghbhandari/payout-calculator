import { connection, type NextRequest } from "next/server";
import type { Ticket } from "@/lib/tradier-orders";
import { guardRequest, respond, submitTicket } from "@/lib/server/tradier-orders-service";

/** Room for the whole sequence: read positions and the log, write the intent, send, look up a lost reply. */
export const maxDuration = 60;

/**
 * POST /admin/trading/orders/api/orders?account=paper|live   body: { ticket, preview, acknowledgeForeign }
 * With preview: true, Tradier's dry run (nothing is placed) plus any held
 * position the order touches. With preview: false, places the order on the
 * named account (paper or LIVE). The ticket is fully checked again on the server (Master Admin).
 */
export async function POST(request: NextRequest) {
  await connection();
  const guard = await guardRequest(request, { mutation: true });
  if ("response" in guard) return guard.response;
  let body: { ticket?: unknown; preview?: unknown; acknowledgeForeign?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return respond({ status: 400, body: { ok: false, error: "Invalid request." } });
  }
  const ticket = body?.ticket;
  if (!ticket || typeof ticket !== "object" || !["option", "spread", "stock", "close", "close-legs"].includes(String((ticket as { kind?: unknown }).kind))) {
    return respond({ status: 400, body: { ok: false, error: "Invalid order ticket." } });
  }
  return respond(
    await submitTicket(guard.account, guard.admin, ticket as Ticket, {
      preview: body.preview !== false,
      acknowledgeForeign: body.acknowledgeForeign === true,
    }),
  );
}
