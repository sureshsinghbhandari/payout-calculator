import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { AdminBreadcrumb, AdminCard, AdminFrame, AdminLoading } from "@/components/admin/AdminFrame";
import { OrdersPage } from "@/components/admin/trading/orders/OrdersPage";
import { toPublicAdmin } from "@/lib/accounts";
import { requireAdminPage } from "@/lib/server/auth";
import { isTradierConfigured, maskedTradierAccount, TRADIER_ACCOUNTS } from "@/lib/server/tradier";
import { isOrderLogConfigured } from "@/lib/server/tradier-order-log";
import { ACCOUNT_KINDS } from "@/lib/tradier-orders";
import type { AccountChoice } from "@/lib/tradier-orders-api";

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
 * Settings > Trading orders: places, watches, edits and cancels orders on a
 * Tradier account, straight from this app's server to Tradier; nothing goes
 * through the separate trading app. Two accounts, each optional: a paper
 * (sandbox) account to try things on, and the LIVE account Tradier_Suresh
 * Live. Master Admin only. Tokens stay on the server; the page gets each
 * account id masked.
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

  const accounts: AccountChoice[] = ACCOUNT_KINDS.filter((kind) => isTradierConfigured(kind)).map((kind) => ({
    kind,
    label: TRADIER_ACCOUNTS[kind].label,
    masked: maskedTradierAccount(kind),
  }));

  if (accounts.length === 0 || !isOrderLogConfigured()) {
    return (
      <AdminFrame user={toPublicAdmin(user)}>
        {breadcrumb}
        <h1 className="mb-5 text-2xl font-semibold text-slate-900">Trading orders</h1>
        <AdminCard>
          <p className="text-sm text-slate-700">
            This is not set up yet. It places orders directly with Tradier, on a paper (practice) account, the LIVE account{" "}
            <strong>{TRADIER_ACCOUNTS.live.label}</strong>, or both. Add these settings (in <code className={code}>.env.local</code> for local use, and
            in the host&apos;s environment settings, marked sensitive), then redeploy:
          </p>
          <ul className="mt-3 list-disc space-y-1 pl-6 text-sm text-slate-700">
            {accounts.length === 0 && (
              <>
                <li>
                  Paper account (simulated fills, prices 15 minutes delayed): <code className={code}>TRADIER_PAPER_ACCESS_TOKEN</code> and{" "}
                  <code className={code}>TRADIER_PAPER_ACCOUNT_ID</code>, the sandbox token and account number from Tradier&apos;s API settings page.
                </li>
                <li>
                  LIVE account (real money): <code className={code}>TRADIER_ACCESS_TOKEN</code> and <code className={code}>TRADIER_ACCOUNT_ID</code> (the
                  same token the trading app uses).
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
      <OrdersPage accounts={accounts} />
    </AdminFrame>
  );
}
