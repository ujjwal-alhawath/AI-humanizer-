/**
 * Helpers for checking whether Clerk environment keys have been configured.
 * Publishable keys are safe to check in client/server code; secret keys are
 * checked strictly on the server.
 */
export function isClerkPublishableKeyConfigured(): boolean {
  const publishableKey = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY?.trim() ?? "";
  return /^pk_(test|live)_[A-Za-z0-9_-]+=*$/.test(publishableKey);
}

export function isClerkServerConfigured(): boolean {
  const secretKey = process.env.CLERK_SECRET_KEY?.trim() ?? "";
  return isClerkPublishableKeyConfigured() && /^sk_(test|live)_[A-Za-z0-9_-]+=*$/.test(secretKey);
}
