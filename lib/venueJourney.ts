import { coarsenViewerPoint } from "@/lib/geo";

export type VenueJourneyLeg = {
  mode: string;
  summary?: string;
  durationMinutes?: number;
  departureTime?: string;
  arrivalTime?: string;
};

export type VenueJourney = {
  durationMinutes: number;
  departureTime?: string;
  arrivalTime?: string;
  legs: VenueJourneyLeg[];
};

export type JourneyPoint = {
  lat: number;
  lng: number;
};

function isFinitePoint(point: JourneyPoint | null): point is JourneyPoint {
  return Boolean(
    point &&
      Number.isFinite(point.lat) &&
      Number.isFinite(point.lng),
  );
}

/** Pick the shortest usable itinerary without mutating the API response. */
export function optimalJourney(
  journeys: readonly VenueJourney[],
): VenueJourney | null {
  let best: VenueJourney | null = null;
  for (const journey of journeys) {
    if (
      !Number.isFinite(journey.durationMinutes) ||
      journey.durationMinutes < 0 ||
      journey.legs.length === 0
    ) {
      continue;
    }
    if (!best || journey.durationMinutes < best.durationMinutes) best = journey;
  }
  return best;
}

/** Maps directions link; includes the viewer as origin when known. */
export function venueDirectionsUrl(
  venue: JourneyPoint,
  user: JourneyPoint | null,
  options: { mode?: "transit" | "walking"; platform?: "ios" | "android" | null } = {},
): string {
  const mode = options.mode ?? "transit";
  const roundedVenue = mode === "walking" ? venue : coarsenViewerPoint(venue);
  if (options.platform === "ios" && mode === "walking") {
    const params = new URLSearchParams({
      daddr: `${roundedVenue.lat},${roundedVenue.lng}`,
      dirflg: "w",
    });
    if (isFinitePoint(user)) {
      const roundedUser = coarsenViewerPoint(user);
      params.set("saddr", `${roundedUser.lat},${roundedUser.lng}`);
    }
    return `https://maps.apple.com/?${params.toString()}`;
  }
  const params = new URLSearchParams({
    api: "1",
    destination: `${roundedVenue.lat},${roundedVenue.lng}`,
    travelmode: mode,
  });
  if (isFinitePoint(user)) {
    const roundedUser = coarsenViewerPoint(user);
    params.set("origin", `${roundedUser.lat},${roundedUser.lng}`);
  }
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function optionalNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function parseLeg(value: unknown): VenueJourneyLeg | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const mode = optionalString(raw.mode);
  if (!mode) return null;

  const leg: VenueJourneyLeg = { mode };
  const summary = optionalString(raw.summary);
  const durationMinutes = optionalNumber(raw.durationMinutes);
  const departureTime = optionalString(raw.departureTime);
  const arrivalTime = optionalString(raw.arrivalTime);
  if (summary) leg.summary = summary;
  if (durationMinutes !== undefined) leg.durationMinutes = durationMinutes;
  if (departureTime) leg.departureTime = departureTime;
  if (arrivalTime) leg.arrivalTime = arrivalTime;
  return leg;
}

export function parseJourneys(value: unknown): VenueJourney[] {
  if (!Array.isArray(value)) return [];

  const journeys: VenueJourney[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const raw = item as Record<string, unknown>;
    const durationMinutes = optionalNumber(raw.durationMinutes);
    if (durationMinutes === undefined || durationMinutes < 0 || !Array.isArray(raw.legs)) {
      continue;
    }
    const legs = raw.legs
      .map(parseLeg)
      .filter((leg): leg is VenueJourneyLeg => leg !== null);
    if (legs.length === 0) continue;

    const journey: VenueJourney = { durationMinutes, legs };
    const departureTime = optionalString(raw.departureTime);
    const arrivalTime = optionalString(raw.arrivalTime);
    if (departureTime) journey.departureTime = departureTime;
    if (arrivalTime) journey.arrivalTime = arrivalTime;
    journeys.push(journey);
  }
  return journeys;
}
