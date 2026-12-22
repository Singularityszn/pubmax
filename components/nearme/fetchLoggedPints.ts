import type { NearPriceTrustItem } from "@/lib/nearPriceTrustEvidence";

import { startNearPriceTrustRequest } from "./useNearPriceTrust";

/** A list, and the first read of the map, wait no longer than this for the logged prices. */
const LOGGED_PINTS_WAIT_MS = 3_000;

/** Every pub where a drinker's logged pint is the price. Null when the logs cannot be read, so the listed prices stay. */
export async function fetchLoggedPints(waitMs = LOGGED_PINTS_WAIT_MS): Promise<NearPriceTrustItem[] | null> {
  const request = startNearPriceTrustRequest("/api/near-price-trust?logged=1");
  const timer = setTimeout(request.abort, waitMs);
  return request.promise
    .then(({ status, results }) => (status === "ready" ? results : null), () => null)
    .finally(() => clearTimeout(timer));
}
