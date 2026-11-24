import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { AdminBreadcrumb, AdminCard, AdminFrame, AdminLoading } from "@/components/admin/AdminFrame";
import { StrategyTrackerEditor } from "@/components/admin/StrategyTrackerEditor";
import { toPublicAdmin } from "@/lib/accounts";
import { requireAdminPage } from "@/lib/server/auth";
import { isStrategyStorageConfigured, readStrategies, type StrategyRead } from "@/lib/server/strategy-tracker-store";
import { formatTimestamp } from "@/lib/time";

export const metadata: Metadata = {
  title: "Strategy Tracker | Admin | Investment Payout Calculator",
  robots: { index: false, follow: false },
};

export default function StrategyTrackerPage() {
  return (
    <Suspense fallback={<AdminLoading />}>
      <StrategyTrackerContent />
    </Suspense>
  );
}

async function StrategyTrackerContent() {
  await connection();
  // Master Admins only.
  const user = await requireAdminPage("strategies.manage");

  let read: StrategyRead | null = null;
  try {
    read = await readStrategies();
  } catch (error) {
    console.error("Reading the strategy tracker failed", error);
  }

  return (
    <AdminFrame user={toPublicAdmin(user)}>
      <AdminBreadcrumb items={[{ label: "Admin", href: "/admin/inquiries" }, { label: "Strategy Tracker" }]} />
      <div className="mb-6">
        <h1 className="text-2xl font-semibold text-slate-900">Strategy Tracker</h1>
        <p className="mt-1 text-sm text-slate-600">
          The India and US strategies each account runs. Free text only.
          {read?.stored.savedAt && (
            <>
              {" "}
              Last saved {formatTimestamp(read.stored.savedAt)}
              {read.stored.savedBy ? ` by ${read.stored.savedBy}` : ""}.
            </>
          )}
        </p>
      </div>

      {!read ? (
        <AdminCard>
          <p role="alert" className="text-sm font-medium text-red-700">
            The Strategy Tracker could not be loaded. Reload the page to try again.
          </p>
        </AdminCard>
      ) : (
        <div className="space-y-4">
          {read.invalid && (
            <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              The saved Strategy Tracker could not be read, so an empty list is shown. Saving replaces it.
            </p>
          )}
          <StrategyTrackerEditor
            initialRows={read.stored.rows}
            initialVersion={read.version}
            storageConfigured={isStrategyStorageConfigured()}
          />
        </div>
      )}
    </AdminFrame>
  );
}
