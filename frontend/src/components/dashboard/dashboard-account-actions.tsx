"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";

export function DashboardAccountActions() {
  const router = useRouter();
  const [isRefreshing, startTransition] = useTransition();

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={isRefreshing}
      onClick={() => startTransition(() => router.refresh())}
      className="gap-1.5"
    >
      <RefreshCw className={`size-3.5 ${isRefreshing ? "animate-spin" : ""}`} />
      Refresh
    </Button>
  );
}
