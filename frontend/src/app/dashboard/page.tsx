import { Suspense } from "react";
import type { Metadata } from "next";
import { AuthenticatedDashboard } from "@/components/dashboard/authenticated-dashboard";
import { Card, CardContent, CardHeader } from "@/components/ui/card";

export const metadata: Metadata = {
  title: "Dashboard",
  description:
    "View your Humanize AI account profile, current subscription plan, remaining word allowance, and humanization history.",
};

function DashboardSkeleton() {
  return (
    <div className="flex flex-col gap-6">
      <div className="h-14 animate-pulse rounded-lg bg-muted/50" />
      <div className="grid gap-5 sm:grid-cols-2">
        {[1, 2].map((idx) => (
          <Card key={idx}>
            <CardHeader className="space-y-2">
              <div className="h-4 w-28 animate-pulse rounded bg-muted" />
              <div className="h-6 w-36 animate-pulse rounded bg-muted" />
            </CardHeader>
            <CardContent>
              <div className="h-4 w-full animate-pulse rounded bg-muted/70" />
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}

export default function DashboardPage() {
  return (
    <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 sm:py-10">
      <Suspense fallback={<DashboardSkeleton />}>
        <AuthenticatedDashboard />
      </Suspense>
    </main>
  );
}
