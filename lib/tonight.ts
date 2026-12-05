// Pure, client-safe helper logic for the first-class /tonight screen. Kept free
// of Node- and React-only imports so both the client screen and tests can use it.
// The primary page reads the shared What's-On spine; opportunity helpers remain
// for the secondary CityMCP overlay and derive its facets from returned kinds.

import type { TonightLocalityBasis } from "@/lib/analyticsEvents";
import { haversineKm } from "@/lib/haversine";
import { resolveNightPatch, type RememberedArea } from "@/lib/nightPatches";
import { walkMinutesFromKm } from "@/lib/walkMinutes";
import type { ThingsToDoOpportunity } from "@/lib/citymcp/client";

export type TonightOpportunity = ThingsToDoOpportunity;

export function tonightHeading(basis: TonightLocalityBasis): string {
  return basis === "london-default"
    ? "What’s on across London tonight."
    : "What’s on near you tonight.";
}

/**
 * Honest coverage summary for the header. Thin nights are labelled as thin
 * rather than dressed up; the zero case is owned by the screen's empty state.
 */
export function coverageLabel(count: number): string {
  if (count <= 0) return "Nothing confirmed tonight yet";
  if (count <= 2) return `Thin tonight, ${count} confirmed`;
  return `${count} things on tonight`;
}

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

// ── Remembered-patch continuity (#427 nightPatches seam) ────────────────────

/** Where Tonight's rows should order from, and whether to say so. */
export type TonightNear = {
  near: Coord;
  /** Patch label to name in the provenance line; null when the order comes
   *  from the viewer's real position (the header already says "near you"). */
  patchLabel: string | null;
};

/**
 * One ordering answer for the Tonight page: the viewer's real position when
 * they've shared it, else the heart of the area they last chose anywhere in
 * the app (the map's Near me writes it), else nothing. A remembered BOROUGH
 * has no single heart to order from, so it stays null rather than pretending.
 * Pure so the precedence is hermetically testable.
 */
export function resolveTonightNear(
  origin: Coord | null,
  remembered: RememberedArea | null,
): TonightNear | null {
  if (isFiniteCoord(origin)) return { near: origin, patchLabel: null };
  if (remembered?.kind === "patch") {
    const patch = resolveNightPatch(remembered.id);
    if (patch) return { near: { lat: patch.lat, lng: patch.lng }, patchLabel: patch.label };
  }
  return null;
}

/**
 * The locality basis the tonight list was actually ordered from (§4.9
 * tonight_result_opened). A live position reports "live-location"; a resolved
 * patch centre reports "remembered-patch". A remembered BOROUGH has no canonical
 * centroid, so resolveTonightNear returns null and the list orders — and this
 * reports — "london-default". It never claims a basis the ordering did not use.
 */
export function tonightLocalityBasis(
  hasOrigin: boolean,
  tonightNear: TonightNear | null,
): TonightLocalityBasis {
  if (hasOrigin) return "live-location";
  if (tonightNear?.patchLabel) return "remembered-patch";
  return "london-default";
}

export type VenueRef = {
  id?: string;
  name: string;
  latitude?: number | null;
  longitude?: number | null;
};
