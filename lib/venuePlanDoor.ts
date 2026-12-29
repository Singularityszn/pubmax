import { DEFAULT_CITY_ID, enabledCityContainingPoint, type CityId } from "@/lib/cities";
import { cityIdFromVenueId, isNationalBaseVenueId } from "@/lib/cityVenueIds";
import type { UkBasePub } from "@/lib/ukBasePubs";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";
import type { CrawlMode } from "@/lib/venues";

export function planPubCity(id: string, latitude: number, longitude: number): CityId | null {
  return isNationalBaseVenueId(id)
    ? enabledCityContainingPoint(latitude, longitude)?.id ?? null
    : cityIdFromVenueId(id) ?? DEFAULT_CITY_ID;
}

export function linkedPlanPubId(pub: UkBasePub): string | undefined {
  if (pub.unnamed || !pub.name.trim() || isVerifiedClosedVenue(pub.id) || !isPublicRankablePub(pub)) return;
  const id = pub.curatedVenueId;
  if (!id) return isNationalBaseVenueId(pub.id) ? pub.id : undefined;
  if (isNationalBaseVenueId(id) || isVerifiedClosedVenue(id)) return;
  return isPublicRankablePub({ ...pub, id }) ? id : undefined;
}

const ADD_TO_PLAN_LABEL = "Add to plan";
const IN_PLAN_LABEL = "In plan";

export type VenuePlanDoor =
  | { kind: "stop-1"; label: typeof ADD_TO_PLAN_LABEL }
  | {
      kind: "crawl";
      label: typeof ADD_TO_PLAN_LABEL | typeof IN_PLAN_LABEL;
      inCrawl: boolean;
    };

export function crawlInProgress(input: { mode: CrawlMode; builtCount: number }): boolean {
  return input.mode === "build" && input.builtCount > 0;
}

/**
 * The one plan door a pub sheet shows, or null when the sheet shows none (not a
 * pub, or no crawl to add to and no Stop 1 acceptance on offer). `staysOnMap`
 * is the wide screen, which builds the plan beside the map.
 */
export function phoneVenuePlanDoor(input: {
  isPub: boolean;
  mode: CrawlMode;
  builtIds: readonly string[];
  venueId: string;
  canAcceptStop1: boolean;
  staysOnMap?: boolean;
}): VenuePlanDoor | null {
  if (!input.isPub) return null;
  if ((input.staysOnMap && input.canAcceptStop1)
    || crawlInProgress({ mode: input.mode, builtCount: input.builtIds.length })) {
    const inCrawl = input.builtIds.includes(input.venueId);
    return { kind: "crawl", label: inCrawl ? IN_PLAN_LABEL : ADD_TO_PLAN_LABEL, inCrawl };
  }
  return input.canAcceptStop1 ? { kind: "stop-1", label: ADD_TO_PLAN_LABEL } : null;
}
