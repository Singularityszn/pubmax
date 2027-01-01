import "server-only";

import { publicApiError } from "@/lib/apiError";
import { applyE2ERateLimitAllowance } from "@/lib/e2eRateLimitAllowance";
import { isRateLimited } from "@/lib/pintDrops";
import { clientIp, hashIp } from "@/lib/supabase";

// Match venue detail's per-instance ceiling. No extra database round trip on a
// map read. Changing venue, query or user agent does not start a fresh window.
export function publicPriceReadLimit(request: Request): Response | null {
  const key = `public-price-read:${hashIp(clientIp(request))}`;
  if (!isRateLimited(key, Date.now(), applyE2ERateLimitAllowance(120), 60_000)) return null;
  return publicApiError("Wait a moment, then try again.", "RATE_LIMITED", 429, {
    retryable: true,
    headers: { "Retry-After": "60" },
  });
}
