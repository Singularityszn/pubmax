import { formatGbp } from "@/lib/formatGbp";
import { haversineKm } from "@/lib/haversine";
import type { CategoryPriceIndexStatus, MapLensPrice } from "@/lib/mapExperienceLens";
import { mapVenueListCheapest, mapVenueListLensPrice, mapVenueListPintAnchor } from "@/lib/mapVenueList";
import { compactVenueAnchor, type CompactVenueAnchor } from "@/lib/venueAnchorPresentation";
import { isPubVenueKind } from "@/lib/venueKindFilters";
import type { Venue } from "@/lib/venues";
import { walkMinutesFromKm } from "@/lib/walkMinutes";
import type { MapBounds } from "@/lib/slimShards";
import type { ZonePintIndex } from "@/lib/zones";

// The phone map's resting answer: the cheapest listed price among the venues
// the reader can see, one line under the map. A pure leaf so the peek card, its
// tests and List view's first row all read the same ranking
// (lib/mapVenueList.ts, mapVenueListCheapest).

/** Past this the figure is a guess about a long trip, so the walk is left off. */
export const MAP_PEEK_MAX_WALK_MINUTES = 30;

export function mapPeekViewReady(input: { coverage: boolean | null; delivered: boolean; projectingCurrent: boolean; landing: boolean }): boolean {
  return input.coverage === true && input.delivered && input.projectingCurrent && !input.landing;
}

export function mapPeekViewStatus(input: Parameters<typeof mapPeekViewReady>[0] & { failed: boolean }): "loading" | "unread" | "ready" {
  if (mapPeekViewReady(input)) return "ready";
  if (!input.landing && (input.failed || input.coverage === false)) return "unread";
  return "loading";
}

function mapPeekProjectionIsCurrent(
  projection: { projectionVenues: readonly Venue[] } | null,
  venues: readonly Venue[],
  loadedCityId: string | null,
  cityId: string,
): boolean {
  return projection?.projectionVenues === venues && loadedCityId === cityId;
}

function sameMapPeekBounds(a: MapBounds | null, b: MapBounds | null): boolean {
  return a !== null && b !== null && a.west === b.west && a.east === b.east && a.north === b.north && a.south === b.south;
}

function mapPeekCoverageForView(
  coverage: { cityId: string; bounds: MapBounds; coverage: boolean | null; delivered: boolean } | null,
  cityId: string,
  bounds: MapBounds | null,
) {
  return coverage?.cityId === cityId && sameMapPeekBounds(coverage.bounds, bounds)
    ? { coverage: coverage.coverage, delivered: coverage.delivered }
    : { coverage: null, delivered: false };
}

export function mapPeekStatusForView(input: {
  coverage: Parameters<typeof mapPeekCoverageForView>[0];
  cityId: string;
  bounds: MapBounds | null;
  projection: Parameters<typeof mapPeekProjectionIsCurrent>[0];
  venues: readonly Venue[];
  loadedCityId: string | null;
  landing: boolean;
  failed: boolean;
}): ReturnType<typeof mapPeekViewStatus> {
  return mapPeekViewStatus({
    ...mapPeekCoverageForView(input.coverage, input.cityId, input.bounds),
    projectingCurrent: mapPeekProjectionIsCurrent(
      input.projection, input.venues, input.loadedCityId, input.cityId,
    ),
    landing: input.landing,
    failed: input.failed && input.loadedCityId === input.cityId,
  });
}

type MapPeekAnswer = {
  venueId: string;
  name: string;
  priceGbp: number;
  /** The figure as List view's row prints it: "£X" for the pint default and
   *  for an anchor's own figure, and "<category> · £X" for any other lens
   *  figure, so a cocktail answer never reads as a pint. */
  priceLabel: string;
  /** The anchor the figure belongs to, as List view's row wears it, or null.
   *  Its provenance is spoken in the card's accessible name. */
  anchor: CompactVenueAnchor | null;
  /** What the card prints above the figure, so a set-lunch or a
   *  cocktail figure never reads as the pint answer: the anchor's label, the
   *  lens category, or null for a pint. */
  lineLabel: string | null;
  /** The bare figure, "£X", which the card never shortens. */
  figureLabel: string;
  isPub: boolean;
  /** Whole walking minutes from the reader's own fix, or null without one. */
  walkMinutes: number | null;
};

/**
 * Loading: the current viewport data or projection is pending, or the active
 * lens has not yet read its prices, so no claim is made. None: the reads are
 * complete and nothing in view carries a price. Unread includes a settled
 * failed or incomplete viewport read and a degraded lens index. Partial is
 * the lens index's incomplete read (lib/mapExperienceLens.ts). Neither is
 * "none". Every state keeps the card's footprint, because a card that appears
 * late moves every control above it.
 */
export type MapPeekModel =
  | { status: "loading" }
  | { status: "unavailable" }
  | { status: "none" }
  | { status: "unread" }
  | { status: "partial" }
  | { status: "answer"; answer: MapPeekAnswer };

export function buildMapPeek(input: {
  /** Viewport coverage, delivered rows and the current projection are ready. */
  ready: boolean;
  /** The kind-filtered venues inside the settled view. */
  venues: readonly Venue[];
  /** Active drink lens prices, or null for the pint default. */
  lensPrices?: ReadonlyMap<string, MapLensPrice> | null;
  /** How far the active lens's cross-venue index has read. */
  lensStatus?: CategoryPriceIndexStatus;
  venueSignals?: ReadonlyMap<string, { latestContributorPrice: number | null; latestContributorAt?: number | null }> | null;
  zoneIndex?: ZonePintIndex | null;
  maxPrice?: number;
  /** The reader's own fix. A map centre is not where they stand. */
  reader?: { lat: number; lng: number } | null;
}): MapPeekModel {
  const lensStatus = input.lensStatus ?? "ready";
  if (!input.ready || lensStatus === "idle" || lensStatus === "loading") {
    return { status: "loading" };
  }
  const cheapest = mapVenueListCheapest(
    input.venues,
    input.lensPrices ?? null,
    input.venueSignals ?? null,
    input.zoneIndex ?? null,
    input.maxPrice,
  );
  if (!cheapest) {
    if (lensStatus === "degraded") return { status: "unread" };
    if (lensStatus === "partial") return { status: "partial" };
    return { status: "none" };
  }
  const { venue, priceGbp } = cheapest;
  const lensPrice = input.lensPrices?.get(venue.id) ?? null;
  const anchor = lensPrice ? compactVenueAnchor(venue) : mapVenueListPintAnchor(venue, input.venueSignals ?? null);
  const price = lensPrice
    ? mapVenueListLensPrice(lensPrice, anchor)
    : { priceLabel: formatGbp(priceGbp), anchor };
  let walkMinutes: number | null = null;
  const reader = input.reader;
  if (reader && Number.isFinite(reader.lat) && Number.isFinite(reader.lng)) {
    const minutes = walkMinutesFromKm(
      haversineKm([reader.lng, reader.lat], [venue.longitude, venue.latitude]),
    );
    if (minutes <= MAP_PEEK_MAX_WALK_MINUTES) walkMinutes = minutes;
  }
  return {
    status: "answer",
    answer: {
      venueId: venue.id,
      name: venue.name,
      priceGbp,
      ...price,
      lineLabel: price.anchor?.label ?? lensPrice?.categoryLabel ?? null,
      figureLabel: formatGbp(priceGbp),
      isPub: isPubVenueKind(venue.kind),
      walkMinutes,
    },
  };
}

/** The card's one spoken line, shared by its accessible name and the tests. */
export function mapPeekSummary(model: MapPeekModel): string {
  if (model.status === "loading") return "Looking for the cheapest price in view";
  if (model.status === "unavailable") return "Map unavailable. Browse the pub directory";
  if (model.status === "none") return "No listed price in this view";
  if (model.status === "unread") return "Could not read the prices in this view just now";
  if (model.status === "partial") return "No listed price in this view yet, some prices are still missing";
  const { answer } = model;
  const walk =
    answer.walkMinutes === null ? "" : `, ${answer.walkMinutes} minute walk`;
  const price = answer.anchor ? `${answer.anchor.label} · ${answer.priceLabel}` : answer.priceLabel;
  return `Cheapest in this view: ${price} at ${answer.name}${walk}`;
}
