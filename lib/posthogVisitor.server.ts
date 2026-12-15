import "server-only";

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
