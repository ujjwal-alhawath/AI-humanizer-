import { Suspense } from "react";
import type { Metadata } from "next";
import { ClerkProvider } from "@clerk/nextjs";
import { Geist, Geist_Mono, Playfair_Display } from "next/font/google";
import { SiteFooter } from "@/components/layout/site-footer";
import { SiteHeader } from "@/components/layout/site-header";
import { isClerkPublishableKeyConfigured } from "@/lib/clerk-config";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const playfairSerif = Playfair_Display({
  variable: "--font-editorial-serif",
  subsets: ["latin"],
  weight: ["500", "600", "700"],
});

const appBaseUrl = process.env.NEXT_PUBLIC_APP_URL?.trim() || "http://localhost:3000";

export const metadata: Metadata = {
  metadataBase: new URL(appBaseUrl),
  title: {
    default: "Humanize AI — Make Your Writing Sound More Human",
    template: "%s | Humanize AI",
  },
  description:
    "Improve clarity, readability, and natural flow in research papers, assignments, reports, and professional documents while preserving your original meaning.",
  applicationName: "Humanize AI",
  icons: {
    icon: [
      { url: "/favicon.svg", type: "image/svg+xml" },
      { url: "/humanize-ai-symbol.png", type: "image/png", sizes: "256x256" },
    ],
    shortcut: "/favicon.svg",
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  openGraph: {
    type: "website",
    siteName: "Humanize AI",
    title: "Humanize AI — Make Your Writing Sound More Human",
    description:
      "Improve clarity, readability, and natural flow across research papers, assignments, reports, and academic documents while keeping facts and ideas intact.",
    images: [
      {
        url: "/og-image.png",
        width: 1200,
        height: 630,
        alt: "Humanize AI — Make Your Writing Sound More Human",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Humanize AI — Make Your Writing Sound More Human",
    description:
      "Improve clarity, readability, and natural flow in research papers, assignments, and reports while preserving your original meaning.",
    images: ["/og-image.png"],
  },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  const clerkConfigured = isClerkPublishableKeyConfigured();

  const content = (
    <div className="flex min-h-full flex-1 flex-col">
      <Suspense fallback={<div className="h-14 border-b border-border bg-background/95" />}>
        <SiteHeader clerkConfigured={clerkConfigured} />
      </Suspense>
      <div className="flex flex-1 flex-col">{children}</div>
      <SiteFooter />
    </div>
  );

  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} ${playfairSerif.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col bg-background text-foreground">
        {clerkConfigured ? (
          <ClerkProvider
            signInUrl="/sign-in"
            signUpUrl="/sign-up"
            afterSignOutUrl="/"
          >
            {content}
          </ClerkProvider>
        ) : (
          content
        )}
      </body>
    </html>
  );
}
