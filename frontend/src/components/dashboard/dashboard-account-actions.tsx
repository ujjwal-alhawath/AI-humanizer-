"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { SignOutButton, UserButton } from "@clerk/nextjs";
import { LogOut, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";

export function DashboardAccountActions() {
  const router = useRouter();
  const [isRefreshing, startTransition] = useTransition();

  return (
    <div className="flex items-center gap-2.5">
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
      <UserButton />
      <SignOutButton redirectUrl="/">
        <Button type="button" variant="outline" size="sm" className="gap-1.5">
          <LogOut className="size-3.5" />
          Sign out
        </Button>
      </SignOutButton>
    </div>
  );
}
