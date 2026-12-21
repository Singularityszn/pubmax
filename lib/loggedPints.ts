import type { NearPriceTrustItem } from "@/lib/nearPriceTrustEvidence";
import type { UkBasePub } from "@/lib/ukBasePubs";
import type { SlimVenue } from "@/lib/venuesSlim";

/** The pubs at the prices the map shows: a pint that drinkers logged takes the place of the listed one. */
export function withLoggedPints(venues: SlimVenue[], logged: readonly NearPriceTrustItem[]): SlimVenue[] {
  if (logged.length === 0) return venues;
  const byVenue = new Map(logged.map((pint) => [pint.venueId, pint]));
  return venues.map((venue) => {
    const pint = byVenue.get(venue.id);
    return pint ? {
      ...venue,
      cheapestPrice: pint.price,
      priceSource: pint.publisher ?? undefined,
      priceObservedAt: pint.observedAt ?? undefined,
      cheapestPint: undefined, measure: undefined, fairPint: undefined, bundlePint: undefined,
    } : venue;
  });
}

/** The same rule for pubs of the UK layer, which keep the listed pint beside the logged one. */
export function basePubsWithLoggedPints(pubs: UkBasePub[], logged: ReadonlyMap<string, NearPriceTrustItem>): UkBasePub[] {
  if (!pubs.some((pub) => logged.has(pub.id))) return pubs;
  return pubs.map((pub) => {
    const pint = logged.get(pub.id);
    return pint ? { ...pub, loggedPint: [Math.round(pint.price * 100), pint.observedAt?.slice(0, 10) ?? ""] } : pub;
  });
}

/** The recorded pint that a pin and a list row print: the logged one leads the listed one. */
export function basePubPint(pub: UkBasePub): readonly [pence: number, day: string, ...rest: unknown[]] | undefined {
  return pub.loggedPint ?? pub.listedPint;
}
