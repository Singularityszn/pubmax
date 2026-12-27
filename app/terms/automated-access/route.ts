import { publicApiError } from "@/lib/apiError";
import { PRODUCTION_SITE_ORIGIN } from "@/lib/siteUrlConfig.mjs";
import { CONTACT_EMAIL } from "@/lib/siteContact";

function refuseCollection() {
  return publicApiError(
    `Automated collection requires written permission. Email ${CONTACT_EMAIL} before collecting any data. See ${PRODUCTION_SITE_ORIGIN}/terms#use.`,
    "AUTOMATED_ACCESS_RESTRICTED",
    403,
    { headers: { "X-Robots-Tag": "noindex", Vary: "User-Agent" } },
  );
}

export {
  refuseCollection as GET,
  refuseCollection as POST,
  refuseCollection as PUT,
  refuseCollection as PATCH,
  refuseCollection as DELETE,
  refuseCollection as OPTIONS,
};
