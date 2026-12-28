import { reviewedBaseClub } from "@/lib/ukBaseClubs";
import { isNationalBaseVenueId } from "@/lib/cityVenueIds";
import type { NearPriceTrustItem } from "@/lib/nearPriceTrustEvidence";
import type { UkBasePub } from "@/lib/ukBasePubs";
import type { VenueSignal } from "@/lib/venueSignal";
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

/** City pubs at the pint a Plan prints. As for the UK layer (lib/nationalPlanPub.ts), a single unconfirmed log does not replace a price. */
export function withPlanPints(venues: SlimVenue[], logged: readonly NearPriceTrustItem[]): SlimVenue[] {
  return withLoggedPints(venues, logged.filter((pint) => pint.confirmed));
}

type BaseLoggedPint = Pick<NearPriceTrustItem, "venueId" | "price" | "observedAt" | "confirmed">;

/** The logged pints of the UK layer that the open map read with a sheet or with the reader's own log. */
export function knownBasePints(signals: ReadonlyMap<string, VenueSignal> | null | undefined): BaseLoggedPint[] {
  return [...(signals ?? [])].flatMap(([venueId, signal]): BaseLoggedPint[] => {
    if (!isNationalBaseVenueId(venueId) || reviewedBaseClub(venueId)) return [];
    const day = (at: number | null | undefined) => (at ? new Date(at).toISOString() : null);
    if (signal.latestContributorPrice !== null) {
      const confirmed = signal.communityCorroborated === false ? {} : { confirmed: true as const };
      return [{ venueId, price: signal.latestContributorPrice, observedAt: day(signal.latestContributorAt), ...confirmed }];
    }
    return signal.accountPint ? [{ venueId, price: signal.accountPint.priceGbp, observedAt: day(signal.accountPint.at) }] : [];
  });
}

const NO_PINTS: ReadonlyMap<string, readonly BaseLoggedPint[]> = new Map();

/** The answer for every pub beside the pints that this map knows. */
export function pintsByBasePub(answer: readonly BaseLoggedPint[], known: readonly BaseLoggedPint[]): ReadonlyMap<string, readonly BaseLoggedPint[]> {
  if (answer.length + known.length === 0) return NO_PINTS;
  const pints = new Map<string, BaseLoggedPint[]>();
  for (const pint of [...known, ...answer]) {
    if (!reviewedBaseClub(pint.venueId)) pints.set(pint.venueId, [...(pints.get(pint.venueId) ?? []), pint]);
  }
  return pints;
}

/** The one order for a pin: a confirmed log, then the listed pint, then a single report. In each, the newest leads. */
function leadingLoggedPint(pints: readonly BaseLoggedPint[], listed: boolean): BaseLoggedPint | undefined {
  const newest = (all: readonly BaseLoggedPint[]) =>
    [...all].sort((a, b) => (b.observedAt ?? "").localeCompare(a.observedAt ?? ""))[0];
  return newest(pints.filter(({ confirmed }) => confirmed)) ?? (listed ? undefined : newest(pints));
}

export type BasePintReports = ReturnType<typeof pintsByBasePub>;

export function basePubWithLoggedPints(pub: UkBasePub, logged: BasePintReports): UkBasePub {
  const reports = logged.get(pub.id);
  if (!reports) return pub;
  const pint = leadingLoggedPint(reports, Boolean(pub.listedPint));
  return pint ? { ...pub, loggedPint: [Math.round(pint.price * 100), pint.observedAt?.slice(0, 10) ?? ""] } : pub;
}

/** The same rule for pubs of the UK layer, which keep the listed pint beside the logged one. */
export function basePubsWithLoggedPints(pubs: UkBasePub[], logged: ReadonlyMap<string, readonly BaseLoggedPint[]>): UkBasePub[] {
  if (!pubs.some((pub) => logged.has(pub.id))) return pubs;
  return pubs.map((pub) => basePubWithLoggedPints(pub, logged));
}

/** The recorded pint that a pin and a list row print: the logged one leads the listed one. */
export function basePubPint(pub: UkBasePub): readonly [pence: number, day: string, ...rest: unknown[]] | undefined {
  return pub.kind === "club" ? undefined : pub.loggedPint ?? pub.listedPint;
}
