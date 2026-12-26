import { CITIES, type CityId } from "@/lib/cities";
import { canonicalBundledVenueId } from "@/lib/bundledVenueAliases";
import { isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { readNationalPlanPubs } from "@/lib/nationalPlanPubs.server";
import { loadConciergeVenues } from "@/lib/concierge/venues.server";
import { cultureWaypointPois } from "@/lib/cultureCrawl.server";
import { classifyOpenMeetingPoint, OPEN_PLAN_PLACE_PREFIX } from "@/lib/openSocialCrew";
import type { PlanState, PlanStopDTO } from "@/lib/plan";
import { isPlanStopCount } from "@/lib/planStopCount";
import { planStopsAhead } from "@/lib/planStopsAhead";
import { isNonPublicVenue } from "@/lib/venueKindFilters";
import { confirmedPubClosure, pubClosureLabel } from "@/lib/verifiedClosedPubs";

export type PlanStopTarget = { venueId: string; venueName: string };

/**
 * The ONE answer to "may a Plan hold this Stop id, and what is it called".
 * Stops resolve against a city listing, a public national pub, or a meeting point
 * in the local POI layer. A free-text name cannot become a stop.
 * Public eligibility uses the resolved venue name, so a caller cannot bypass
 * the check with a different label for the same venue ID.
 *
 * Creation scopes the city listings and meeting points. An unlinked national
 * pub has no city pack. Only the submitted stops can add their own records.
 */
export async function planStopResolver(
  cityId?: CityId,
  submitted: readonly unknown[] = [],
): Promise<(raw: unknown) => PlanStopTarget | null> {
  const ids = isPlanStopCount(submitted.length)
    ? submitted.map(submittedVenueId).filter((id): id is string => typeof id === "string" && isNationalBaseVenueId(id))
    : [];
  const cities = ids.length && ids.length === submitted.length ? [] : cityId ? [cityId] : (Object.keys(CITIES) as CityId[]);
  const [venueLists, national] = await Promise.all([
    Promise.all(cities.map((city) => loadConciergeVenues(city))),
    readNationalPlanPubs(ids, "validate"),
  ]);
  if (!national.available) throw new Error("Pub listings unavailable");
  const venuesById = new Map(venueLists.flat().map((venue) => [venue.id, venue]));
  const placesById = new Map(
    cities.flatMap((city) =>
      cultureWaypointPois(city).map((poi) => [poi.id, poi] as const),
    ),
  );
  return (raw: unknown): PlanStopTarget | null => {
    const value = submittedVenueId(raw);
    if (typeof value !== "string") return null;
    const classified = classifyOpenMeetingPoint(value);
    if (classified.kind === "refused") return null;
    if (classified.kind === "place") {
      const poi = placesById.get(classified.placeId);
      return poi
        ? { venueId: `${OPEN_PLAN_PLACE_PREFIX}${poi.id}`, venueName: poi.name }
        : null;
    }
    if (isNationalBaseVenueId(classified.venueId)) {
      const pub = national.pubs.get(classified.venueId);
      return pub ? { venueId: pub.id, venueName: pub.name } : null;
    }
    const venue = venuesById.get(canonicalBundledVenueId(classified.venueId));
    return venue && !isNonPublicVenue(venue)
      ? { venueId: classified.venueId, venueName: venue.name }
      : null;
  };
}

/**
 * Rebuild a proposed route from the server-owned data. A Plan does not persist
 * a city yet, so replacement resolves every ID through planStopResolver
 * across the shipped cities. Any refused stop invalidates the whole route,
 * except a closed pub that the saved plan holds as history (`past`).
 */
export async function canonicalPlanRoute(raw: unknown, past: readonly PlanStopTarget[] = []): Promise<PlanStopDTO[] | null> {
  if (!Array.isArray(raw) || !isPlanStopCount(raw.length)) return null;
  const resolve = await planStopResolver(undefined, raw);
  const stops = raw.map((value, position) => {
    const id = submittedVenueId(value);
    const target = resolve(value) ?? past.find((stop) => stop.venueId === id);
    return target ? { venueId: target.venueId, venueName: target.venueName, position } : null;
  });
  if (stops.some((stop) => stop === null)) return null;
  const resolved = stops as PlanStopDTO[];
  const ids = resolved.map((stop) => canonicalBundledVenueId(stop.venueId));
  return new Set(ids).size === ids.length ? resolved : null;
}

function submittedVenueId(stop: unknown): unknown {
  return stop && typeof stop === "object" ? (stop as Record<string, unknown>).venueId : stop;
}

/**
 * The closed pubs that the saved plan holds as history, so a new route may keep
 * them. A save that also moves the plan passes the new start: a past plan that
 * becomes a coming night keeps no closed pub.
 */
export function pastClosedStops(saved: PlanState, startTime = saved.plan.startTime): PlanStopTarget[] {
  return planStopsAhead({ ...saved, plan: { ...saved.plan, startTime } }, saved.stops).filter((stop) => !stop.closure && pubClosureLabel(stop.venueId));
}

/** Why a route was refused, when one of its pubs has closed. */
export function closedStopLine(raw: unknown, past: readonly PlanStopTarget[] = []): string | null {
  if (!Array.isArray(raw)) return null;
  for (const stop of raw) {
    const id = submittedVenueId(stop);
    if (typeof id !== "string" || past.some((kept) => kept.venueId === id) || !pubClosureLabel(id)) continue;
    return `${confirmedPubClosure(id)?.name ?? "One of these pubs"} is closed. Swap it for another pub, then save.`;
  }
  return null;
}

export function startStopChanged(
  before: readonly Pick<PlanStopDTO, "venueId">[],
  after: readonly Pick<PlanStopDTO, "venueId">[],
): boolean {
  return before[0]?.venueId !== after[0]?.venueId;
}
