import { publicApiError } from "@/lib/apiError";
import { resolveClientIp } from "@/lib/clientIpTrust";
import { ingestRateLimited } from "@/lib/ingestRateLimit";
import { hashIp } from "@/lib/rateLimitHash";
import { PRODUCTION_SITE_ORIGIN } from "@/lib/siteUrlConfig.mjs";
import { CONTACT_EMAIL } from "@/lib/siteContact";

const notice = `Automated collection requires written permission. Email ${CONTACT_EMAIL} before collecting any data. See ${PRODUCTION_SITE_ORIGIN}/terms#use.`;
const headers = { "X-Robots-Tag": "noindex", Vary: "User-Agent" };

function refuseCollection() {
  return publicApiError(notice, "AUTOMATED_ACCESS_RESTRICTED", 403, { headers });
}

// Refusals must never spend a visitor's write budget or call the database.
const writeAttempts = new Map<string, number[]>();

function refuseWrite(request: Request) {
  const address = resolveClientIp((name) => request.headers.get(name));
  if (ingestRateLimited(hashIp(address), Date.now(), 8, 60_000, writeAttempts)) {
    return publicApiError(notice, "RATE_LIMITED", 429, { headers });
  }
  return refuseCollection();
}

export {
  refuseCollection as GET,
  refuseCollection as OPTIONS,
  refuseWrite as POST,
  refuseWrite as PUT,
  refuseWrite as PATCH,
  refuseWrite as DELETE,
};
