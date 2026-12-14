"use client";

import Link from "next/link";
import { Show, SignOutButton, UserButton } from "@clerk/nextjs";
import { LogOut } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";

interface AuthHeaderControlsProps {
  readonly clerkConfigured: boolean;
  readonly mobile?: boolean;
  readonly onNavigate?: () => void;
}

export function AuthHeaderControls({
  clerkConfigured,
  mobile = false,
  onNavigate,
}: AuthHeaderControlsProps) {
  if (!clerkConfigured) {
    return (
      <div className={mobile ? "flex flex-col gap-2" : "flex items-center gap-2"}>
        <Link
          href="/sign-in"
          onClick={onNavigate}
          className={buttonVariants({
            variant: "ghost",
            size: mobile ? "default" : "sm",
            className: mobile ? "w-full" : undefined,
          })}
        >
          Sign in
        </Link>
        <Link
          href="/sign-up"
          onClick={onNavigate}
          className={buttonVariants({
            variant: "default",
            size: mobile ? "default" : "sm",
            className: mobile ? "w-full" : undefined,
          })}
        >
          Get started
        </Link>
      </div>
    );
  }

  return (
    <>
      <Show when="signed-out">
        <div className={mobile ? "flex flex-col gap-2" : "flex items-center gap-2"}>
          <Link
            href="/sign-in"
            onClick={onNavigate}
            className={buttonVariants({
              variant: "ghost",
              size: mobile ? "default" : "sm",
              className: mobile ? "w-full" : undefined,
            })}
          >
            Sign in
          </Link>
          <Link
            href="/sign-up"
            onClick={onNavigate}
            className={buttonVariants({
              variant: "default",
              size: mobile ? "default" : "sm",
              className: mobile ? "w-full" : undefined,
            })}
          >
            Get started
          </Link>
        </div>
      </Show>

      <Show when="signed-in">
        <div className={mobile ? "flex flex-col gap-2.5" : "flex items-center gap-2"}>
          <div className={mobile ? "flex items-center justify-between py-1" : "flex items-center"}>
            <UserButton />
            {mobile && <span className="text-xs text-muted-foreground">Account</span>}
          </div>
          <SignOutButton redirectUrl="/">
            <Button
              type="button"
              variant={mobile ? "outline" : "ghost"}
              size={mobile ? "default" : "sm"}
              onClick={onNavigate}
              className={
                mobile
                  ? "w-full gap-1.5"
                  : "gap-1.5 text-muted-foreground hover:text-foreground"
              }
            >
              <LogOut className="size-3.5" />
              Sign out
            </Button>
          </SignOutButton>
        </div>
      </Show>
    </>
  );
}
