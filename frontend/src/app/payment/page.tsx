import { Suspense } from "react";
import type { Metadata } from "next";
import { Loader2 } from "lucide-react";
import { ManualPaymentCheckout } from "@/components/payments/manual-payment-checkout";

export const metadata: Metadata = {
  title: "Manual Payment Checkout",
  description:
    "Pay for your Humanize AI Pro or Premium subscription via UPI or bank transfer and upload confirmation proof.",
};

function PaymentPageFallback() {
  return (
    <div className="flex min-h-[300px] items-center justify-center">
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin text-primary" />
        Loading checkout...
      </div>
    </div>
  );
}

export default function PaymentPage() {
  return (
    <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 sm:py-10">
      <Suspense fallback={<PaymentPageFallback />}>
        <ManualPaymentCheckout />
      </Suspense>
    </main>
  );
}
