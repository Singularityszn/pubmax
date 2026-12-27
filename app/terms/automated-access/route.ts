import { publicApiError } from "@/lib/apiError";
import { PRODUCTION_SITE_ORIGIN } from "@/lib/siteUrlConfig.mjs";
import { CONTACT_EMAIL } from "@/lib/siteContact";

export function GET() {
  return publicApiError(
    `Automated collection requires written permission. Email ${CONTACT_EMAIL} before collecting any data. See ${PRODUCTION_SITE_ORIGIN}/terms#use.`,
    "AUTOMATED_ACCESS_RESTRICTED",
    403,
    { headers: { "X-Robots-Tag": "noindex", Vary: "User-Agent" } },
  );
}
