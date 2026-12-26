import { Suspense } from "react";
import type { Metadata } from "next";
import { Loader2 } from "lucide-react";
import { AdminPaymentDashboard } from "@/components/admin/admin-payment-dashboard";

export const metadata: Metadata = {
  title: "Admin Payment Console",
  description:
    "Restricted administrative console for monitoring Cashfree transactions, subscriptions, reconciliation, and audit logs.",
};

function AdminPageFallback() {
  return (
    <div className="flex min-h-[300px] items-center justify-center">
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin text-primary" />
        Loading Cashfree admin console...
      </div>
    </div>
  );
}

export default function AdminPage() {
  return (
    <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 sm:py-10">
      <Suspense fallback={<AdminPageFallback />}>
        <AdminPaymentDashboard />
      </Suspense>
    </main>
  );
}
