import { MAX_PUBLIC_PRICE_VENUES } from "@/lib/publicPricePresence";
import { MAX_BASE_VENUE_IDS_PER_REQUEST, MAX_PROVISIONAL_BASE_VENUE_IDS } from "@/lib/ukBasePubs";

type MapReadScope = "provisional-base" | "base-price-presence";

/** The server budgets each read in whole groups, so a chunk carries only whole groups. */
const GROUP: Record<MapReadScope, number> = {
  "provisional-base": MAX_PROVISIONAL_BASE_VENUE_IDS,
  "base-price-presence": MAX_PUBLIC_PRICE_VENUES,
};

// An older server accepts only one group per request. The page remembers the
// first refusal so it does not pay for an oversized request again.
const singleGroupScopes = new Set<MapReadScope>();

/** Base ids one map read may carry on this page. */
export function mapReadChunkSize(scope: MapReadScope): number {
  const group = GROUP[scope];
  return singleGroupScopes.has(scope) ? group : Math.floor(MAX_BASE_VENUE_IDS_PER_REQUEST / group) * group;
}

/**
 * True when a server refused a multi-group read as invalid. The page then
 * reads one group at a time, so the caller asks again and a piece never splits.
 */
export function singleGroupRetry(scope: MapReadScope, status: number, chunkLength: number): boolean {
  if (status !== 400 || chunkLength <= GROUP[scope]) return false;
  singleGroupScopes.add(scope);
  return true;
}
