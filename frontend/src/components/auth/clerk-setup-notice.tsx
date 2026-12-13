import Link from "next/link";
import { KeyRound } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export function ClerkSetupNotice({ mode }: { readonly mode: "sign-in" | "sign-up" }) {
  const title = mode === "sign-in" ? "Sign In" : "Create Account";

  return (
    <Card className="w-full max-w-md border-border/80 shadow-sm">
      <CardHeader className="gap-2">
        <Badge variant="outline" className="w-fit">
          Clerk Configuration Required
        </Badge>
        <CardTitle className="flex items-center gap-2 text-xl">
          <KeyRound className="size-5 text-indigo-600" />
          {title} Unavailable Yet
        </CardTitle>
        <CardDescription>
          Clerk authentication keys have not been configured in this local environment.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-sm text-muted-foreground">
        <p className="leading-relaxed">
          To enable real sign-in, sign-up, and protected dashboard access, add your Clerk
          keys to <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">frontend/.env.local</code>{" "}
          and <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">backend/.env</code>:
        </p>
        <ul className="space-y-1 rounded-lg border bg-muted/40 p-3 font-mono text-xs text-foreground">
          <li>NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_test_...</li>
          <li>CLERK_SECRET_KEY=sk_test_...</li>
        </ul>
        <div className="flex gap-2 pt-1">
          <Link href="/" className={buttonVariants({ variant: "outline", size: "sm" })}>
            Return Home
          </Link>
          <Link href="/humanizer" className={buttonVariants({ size: "sm" })}>
            Open Editor Preview
          </Link>
        </div>
      </CardContent>
    </Card>
  );
}
