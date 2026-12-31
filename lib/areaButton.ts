// Pure derivations behind the map's Area button (the top-bar control that names
// the Night Area under the map centre and opens a sheet of that area's cheapest
// pints + a "go somewhere else" grid). The sheet's own price list lives in
// lib/areaDrinks.ts, so the opening map does not download it.
//
// House pattern (see lib/mapVenueList.ts): all the logic lives here, hermetic
// and node-testable, so the React shell in components/map/AreaButton.tsx is a
// thin render over these models. No fs, no serverEnv, no route imports — safe
// to import on the client and to unit test without a DOM.

import type { CityId } from "@/lib/cities";
import type { MapChosenAreaSelection } from "@/lib/mapChosenArea";
import { haversineKm } from "@/lib/haversine";
import { boundsAreUsable, viewReachKm } from "@/lib/mapViewReach";
import {
  getNightAreasForCity,
  isNightAreaRouteReady,
  type NightArea,
} from "@/lib/nightAreas";
import type { MapBounds } from "@/lib/slimShards";

/**
 * Radius of the ad-hoc "area" the sheet derives around a locality/borough
 * centroid — the place a map-search result flies to that is NOT one of the
 * modelled Night Areas. A modelled area carries its own `radiusKm`; a plain
 * place does not, so search borrows this tight, walkable ring (~a 15-minute
 * stroll) to gather the pubs the arrival should show.
 */
export const LOCALITY_RADIUS_KM = 1.2;

/** Default camera zoom a modelled-area fly settles on when the option names no
 *  deeper zoom of its own (a locality search result flies a notch deeper). */
export const DEFAULT_AREA_FLY_ZOOM = 14;

/**
 * How long the Area sheet waits after a search-driven fly before it opens, so
 * the pubs appear AS the camera settles rather than mid-flight. Mirrors the
 * cinematic fly duration the canvas uses for an area focus. Reduced-motion
 * jumps the camera instantly, so the sheet opens on the next tick instead.
 */
const AREA_SHEET_SETTLE_MS = 900;

/** The delay before the Area sheet opens after a search select: the fly's
 *  settle time normally, ~immediate (0) when the camera jumps under
 *  reduced-motion so the pubs never trail an instant camera. */
export function areaSheetOpenDelay(reducedMotion: boolean): number {
  return reducedMotion ? 0 : AREA_SHEET_SETTLE_MS;
}

/**
 * The Night Area whose region contains the map centre.
 *
 * A Night Area's region is the circle of `radiusKm` around its `centre`. When
 * the centre point sits inside more than one region the nearest area centre
 * wins; when it sits between areas (inside none) we fall back to the nearest
 * area overall, so the label is never blank while panning open country. Invalid
 * coordinates and cities with no modelled areas return null.
 */
export function areaUnderCentre(
  cityId: CityId,
  center: [number, number],
): NightArea | null {
  const [lng, lat] = center;
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
  const areas = getNightAreasForCity(cityId);
  if (areas.length === 0) return null;

  let containing: NightArea | null = null;
  let containingKm = Number.POSITIVE_INFINITY;
  let nearest: NightArea | null = null;
  let nearestKm = Number.POSITIVE_INFINITY;
  for (const area of areas) {
    const km = haversineKm([lng, lat], [area.centre.lng, area.centre.lat]);
    if (km < nearestKm) {
      nearest = area;
      nearestKm = km;
    }
    if (km <= area.radiusKm && km < containingKm) {
      containing = area;
      containingKm = km;
    }
  }
  return containing ?? nearest;
}

/**
 * How far the view may reach past the named area and still be "over" it,
 * measured as a multiple of that area's own radius.
 *
 * A view four times the area's reach shows a region the area does not own, so
 * the name would be a claim about ground the reader can see is elsewhere.
 */
const CLAIM_MAX_VIEW_RADIUS_MULTIPLE = 2;

function centreIsInView(area: NightArea, bounds: MapBounds): boolean {
  return (
    area.centre.lng >= bounds.west &&
    area.centre.lng <= bounds.east &&
    area.centre.lat >= bounds.south &&
    area.centre.lat <= bounds.north
  );
}

/**
 * The Night Area the VIEW may be named after, or null when it may name none.
 *
 * areaUnderCentre answers a different question: which area is closest, so a
 * sheet always has pubs to list. A chip that PRINTS a place name makes a claim
 * about what is on screen, and the nearest-area fallback made that claim false
 * twice: "Camden" over a pub in North Finchley, "Balham" over a view holding
 * Luton to Crawley. Three rules, all of which must hold:
 *
 *  1. Containment. The map centre sits inside the area's own region. No
 *     nearest-area fallback, because "nearest" is not "over".
 *  2. One heart. No other area's centre is on screen. A view holding two areas
 *     spans them both, so it is neither of them.
 *  3. Scale. The view reaches no further than CLAIM_MAX_VIEW_RADIUS_MULTIPLE
 *     times the area's radius, which holds rule 2 honest in a city that models
 *     one area.
 *
 * Null is not a failure. It is the honest answer for a wide view, and
 * lib/mapPlaceName.ts names the town or the city instead.
 */
export function areaClaimedByViewport(
  cityId: CityId,
  center: [number, number],
  bounds: MapBounds | null | undefined,
): NightArea | null {
  if (!bounds || !boundsAreUsable(bounds)) return null;
  const [lng, lat] = center;
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
  const areas = getNightAreasForCity(cityId);
  if (areas.length === 0) return null;

  let claimed: NightArea | null = null;
  let claimedKm = Number.POSITIVE_INFINITY;
  for (const area of areas) {
    const km = haversineKm([lng, lat], [area.centre.lng, area.centre.lat]);
    if (km <= area.radiusKm && km < claimedKm) {
      claimed = area;
      claimedKm = km;
    }
  }
  if (!claimed) return null;

  if (viewReachKm([lng, lat], bounds) > claimed.radiusKm * CLAIM_MAX_VIEW_RADIUS_MULTIPLE) {
    return null;
  }
  for (const area of areas) {
    if (area.slug === claimed.slug) continue;
    if (centreIsInView(area, bounds)) return null;
  }
  return claimed;
}

type AreaCoverageTone = "review" | "capture" | "discovery" | "paused";
export type AreaCoverageLabel = { label: string; tone: AreaCoverageTone } | null;

/**
 * The honest evidence label the plan intake shows, condensed to a chip. Route
 * ready areas return null (no warning needed); everything else says, in pub
 * words, how much of the area we have actually checked. VOICE.md rule 2 keeps
 * the evidence stage names ("capture", "review", "confidence") in the tone,
 * never in the label a thirsty reader sees.
 */
export function areaCoverageLabel(
  area: NightArea,
  now: Date = new Date(),
): AreaCoverageLabel {
  if (isNightAreaRouteReady(area, now)) return null;
  switch (area.coverageStatus) {
    case "captured":
      return { label: "Not all checked", tone: "capture" };
    case "reviewed":
      return { label: "Not all checked", tone: "review" };
    case "discovered":
      return { label: "Rough guess", tone: "discovery" };
    case "paused":
      return { label: "Not all checked", tone: "paused" };
    default:
      return { label: "Not all checked", tone: "review" };
  }
}

export type AreaElsewhereOption = {
  slug: string;
  name: string;
  /** [lng, lat] the map flies to — GeoJSON order, matching the camera helpers. */
  center: [number, number];
  coverage: AreaCoverageLabel;
  /** Optional camera zoom for the fly; undefined lets the map keep its default
   *  area zoom. A locality search result flies a notch deeper than an area. */
  zoom?: number;
  /** What was chosen. A modelled Night Area ("area") opens the sheet as-is; a
   *  "locality"/"borough" opens the ad-hoc radius ring around its centroid.
   *  Undefined (the Area-button "go somewhere else" grid) is always an area. */
  kind?: "area" | "locality" | "borough";
};

/** The modelled Night Areas for the city as a compact "go somewhere else" grid. */
export function areaElsewhereOptions(cityId: CityId): AreaElsewhereOption[] {
  const now = new Date();
  return getNightAreasForCity(cityId).map((area) => ({
    slug: area.slug,
    name: area.name,
    center: [area.centre.lng, area.centre.lat],
    coverage: areaCoverageLabel(area, now),
  }));
}

/**
 * What the Area sheet should show when a map-search suggestion is chosen. A
 * modelled Night Area is named by `slug` (the shell resolves it to the curated
 * area, coverage chip and all); a locality/borough carries the centroid + ring
 * the sheet derives its pubs from directly.
 */
type AreaSheetTarget =
  | { kind: "area"; slug: string; name: string }
  | { kind: "place"; name: string; center: [number, number]; radiusKm: number };

/**
 * The whole search-select journey as one hermetic transition: choosing an area
 * suggestion collapses the search UI, flies the camera, and opens the Area
 * sheet on the chosen target. The React shell is a thin driver over this — it
 * bumps the fly token to `camera`, sets the sheet `target`, and (because
 * `collapseSearch`/`openSheet` are always set) closes the input and opens the
 * sheet as the camera settles. Kept pure so the journey is node-testable.
 */
export type AreaSelectJourney = {
  /** The fly the canvas performs — a modelled area keeps the default zoom, a
   *  locality flies to its own deeper `zoom`. */
  camera: { center: [number, number]; zoom: number };
  /** What the sheet shows on arrival. */
  target: AreaSheetTarget;
  /**
   * The named public place this explicit pick makes current. Its centre comes
   * from the search row, never from viewer location, and is safe to remember.
   */
  rememberedArea: Omit<MapChosenAreaSelection, "cityId">;
  /** Always true: the suggestions panel + input collapse on any select. */
  collapseSearch: true;
  /** Always "area": the pubs display opens once the fly settles. */
  openSheet: "area";
};

export function planAreaSelect(option: AreaElsewhereOption): AreaSelectJourney {
  const kind = option.kind ?? "area";
  const camera = {
    center: option.center,
    zoom: option.zoom ?? DEFAULT_AREA_FLY_ZOOM,
  };
  const target: AreaSheetTarget =
    kind === "area"
      ? { kind: "area", slug: option.slug, name: option.name }
      : { kind: "place", name: option.name, center: option.center, radiusKm: LOCALITY_RADIUS_KM };
  const rememberedArea = {
    kind: kind === "area" ? "night-area" : kind,
    label: option.name,
    slug: option.slug,
    center: option.center,
  } satisfies Omit<MapChosenAreaSelection, "cityId">;
  return {
    camera,
    target,
    rememberedArea,
    collapseSearch: true,
    openSheet: "area",
  };
}

/**
 * How close to the middle of the view a remembered area's centre must sit,
 * measured as a share of the view's own reach. A wide desktop view holds
 * places a long way from where the reader is looking, so "in view" alone would
 * keep Islington on the chip over a Soho pub three kilometres away.
 */
const REMEMBERED_AREA_CENTRAL_SHARE = 0.4;

/**
 * Whether a remembered area may still name the view. A remembered named place
 * is a claim about what is on screen, so it holds only while its own centre is
 * in view and near the middle of it; a reader who pans or jumps to a crawl, a
 * pub or another town no longer sees it. A "near me" marker keeps no point, so
 * it holds only while the reader's live fix is in view, and never without one.
 * The city row holds always. With no usable bounds yet (before the first
 * settle) the remembered label stands, so the chip does not flash the city name
 * on arrival.
 */
export function rememberedAreaNamesView(
  remembered: { kind: string; center?: readonly [number, number] },
  bounds: MapBounds | null | undefined,
  viewCenter: [number, number],
  viewer?: { lat: number; lng: number } | null,
): boolean {
  if (remembered.kind === "near-me" && !viewer) return false;
  if (!bounds || !boundsAreUsable(bounds)) return true;
  if (remembered.kind === "city") return true;
  const inView = (lng: number, lat: number) =>
    lng >= bounds.west && lng <= bounds.east && lat >= bounds.south && lat <= bounds.north;
  if (remembered.kind === "near-me" && viewer) return inView(viewer.lng, viewer.lat);
  if (!remembered.center) return true;
  const [lng, lat] = remembered.center;
  if (!inView(lng, lat)) return false;
  return (
    haversineKm(viewCenter, [lng, lat]) <=
    viewReachKm(viewCenter, bounds) * REMEMBERED_AREA_CENTRAL_SHARE
  );
}
