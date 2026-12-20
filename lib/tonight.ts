import { haversineKm } from "@/lib/haversine";
import { walkMinutesFromKm } from "@/lib/walkMinutes";

type Coord = { lat: number; lng: number };

function isFiniteCoord(c: Coord | null | undefined): c is Coord {
  return (
    !!c &&
    typeof c.lat === "number" &&
    typeof c.lng === "number" &&
    Number.isFinite(c.lat) &&
    Number.isFinite(c.lng)
  );
}

/**
 * Straight-line walk estimate in minutes between two points, or null when
 * either coordinate is missing / non-finite. Deliberately a haversine estimate
 * (not a per-row transit call): deterministic, testable, no N-row API fan-out,
 * and honest once labelled "~N min walk". Clamped to a minimum of 1 so a
 * co-located venue never reads "0 min".
 */
export function walkMinutes(
  from: Coord | null | undefined,
  to: Coord | null | undefined,
): number | null {
  if (!isFiniteCoord(from) || !isFiniteCoord(to)) return null;
  const km = haversineKm([from.lng, from.lat], [to.lng, to.lat]);
  return walkMinutesFromKm(km);
}

/** "~12 min walk" label, or null when minutes are unknown. */
export function walkLabel(minutes: number | null): string | null {
  if (minutes == null || !Number.isFinite(minutes)) return null;
  return `~${minutes} min walk`;
}

export type VenueRef = {
  id?: string;
  name: string;
  latitude?: number | null;
  longitude?: number | null;
};
