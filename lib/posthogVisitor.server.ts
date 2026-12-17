import "server-only";
import { isBlockedUA } from "@posthog/core/utils";

// Both capture routes must present the same browser context to PostHog.
// The caller resolves the address from trusted infrastructure headers.
export function posthogUserAgent(value: string | null): string | undefined {
  if (!value || value.length > 1_000 || /[\r\n]/.test(value)) return undefined;
  return value;
}

export function posthogVisitorHeaders(address: string, userAgent: string | undefined) {
  return {
    "x-forwarded-for": address,
    ...(userAgent ? { "user-agent": userAgent } : {}),
  };
}

// posthog-js drops every event from these user agents before it sends. A route
// that forwards one anyway makes a visitor with product events and no pageview.
export function posthogDropsUserAgent(value: string | null): boolean {
  return process.env.NEXT_PUBLIC_POSTHOG_E2E_ALLOW_BOT !== "1" && isBlockedUA(value ?? undefined);
}
