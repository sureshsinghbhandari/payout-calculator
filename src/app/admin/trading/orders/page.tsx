import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { AdminBreadcrumb, AdminCard, AdminFrame, AdminLoading } from "@/components/admin/AdminFrame";
import { OrdersPage } from "@/components/admin/trading/orders/OrdersPage";
import { toPublicAdmin } from "@/lib/accounts";
import { requireAdminPage } from "@/lib/server/auth";
import { isTradierConfigured, maskedTradierAccount, TRADIER_ACCOUNT_LABEL } from "@/lib/server/tradier";
import { isOrderLogConfigured } from "@/lib/server/tradier-order-log";

export const metadata: Metadata = {
  title: "Trading orders | Admin | Investment Payout Calculator",
  robots: { index: false, follow: false },
};

export default function TradingOrdersPage() {
  return (
    <Suspense fallback={<AdminLoading />}>
      <TradingOrdersContent />
    </Suspense>
  );
}

const code = "rounded bg-slate-100 px-1";

/**
 * Settings > Trading orders: places, watches, edits and cancels orders on the
 * one LIVE Tradier account (Tradier_Suresh Live), straight from this app's
 * server to api.tradier.com; nothing goes through the separate trading app.
 * Master Admin only. The token stays on the server; the page gets the account
 * id masked.
 */
async function TradingOrdersContent() {
  await connection();
  const user = await requireAdminPage("trading.orders");
  const breadcrumb = (
    <AdminBreadcrumb
      items={[
        { label: "Admin", href: "/admin/inquiries" },
        { label: "Trading dashboard", href: "/admin/trading" },
        { label: "Trading orders" },
      ]}
    />
  );

  if (!isTradierConfigured() || !isOrderLogConfigured()) {
    return (
      <AdminFrame user={toPublicAdmin(user)}>
        {breadcrumb}
        <h1 className="mb-5 text-2xl font-semibold text-slate-900">Trading orders</h1>
        <AdminCard>
          <p className="text-sm text-slate-700">
            This is not set up yet. It places real orders on the LIVE Tradier account <strong>{TRADIER_ACCOUNT_LABEL}</strong>, directly with
            Tradier. Add these settings (in <code className={code}>.env.local</code> for local use, and in the host&apos;s environment settings,
            marked sensitive), then redeploy:
          </p>
          <ul className="mt-3 list-disc space-y-1 pl-6 text-sm text-slate-700">
            {!isTradierConfigured() && (
              <>
                <li>
                  <code className={code}>TRADIER_ACCESS_TOKEN</code> — the live account&apos;s access token (the same one the trading app uses; do not
                  regenerate it in Tradier&apos;s dashboard, that would break the trading app).
                </li>
                <li>
                  <code className={code}>TRADIER_ACCOUNT_ID</code> — the account number.
                </li>
              </>
            )}
            {!isOrderLogConfigured() && (
              <li>
                <code className={code}>SUPABASE_URL</code> and <code className={code}>SUPABASE_SERVICE_ROLE_KEY</code> — storage for this app&apos;s
                order log, which is written before every order is sent.
              </li>
            )}
          </ul>
        </AdminCard>
      </AdminFrame>
    );
  }

  return (
    <AdminFrame user={toPublicAdmin(user)}>
      {breadcrumb}
      <OrdersPage account={{ label: TRADIER_ACCOUNT_LABEL, masked: maskedTradierAccount() }} />
    </AdminFrame>
  );
}
