// The cheapest drinks in an area: the Area sheet's list, a saved area and /today.
// They load when a reader opens one of those, never with the opening map.

import { LOCALITY_RADIUS_KM } from "@/lib/areaButton";
import { coffeePilotDrinkLabel, type CoffeePilotListRow } from "@/lib/coffeePilot";
import { comparablePint } from "@/lib/comparablePint.mjs";
import { comparableLensPrice, selectedComparableVenuePint } from "@/lib/comparableVenuePint";
import { formatGbp } from "@/lib/formatGbp";
import { haversineKm } from "@/lib/haversine";
import {
  drinkLensUnknownRowLabel,
  type CategoryPriceIndexStatus,
  type MapLensPrice,
} from "@/lib/mapExperienceLens";
import type { NightArea } from "@/lib/nightAreas";
import type { Venue } from "@/lib/venues";

/** Top of the area's pub list — the ten cheapest, mirroring the plan intake. */
const AREA_PUB_LIMIT = 10;

/**
 * How many of those rows the SHEET prints before it hands over to the picker.
 *
 * The sheet answers two questions: what is cheap here, and how do I go
 * somewhere else. Printing all ten rows answered the first and pushed the
 * second about 650 px below the fold on a 390x844 phone, so a reader looking
 * for "change my area" met a price list and gave up. That became load-bearing
 * when a failed Near me started offering "Pick an area" as its way on.
 *
 * Three rows is the lead: enough to read as an answer, short enough that the
 * picker's own heading lands inside the first screen. The rest are not hidden.
 * They are on the map, which is the product, and the row under the lead names
 * how many are left and takes the reader there.
 */
export const AREA_SHEET_LEAD_ROWS = 3;

/** What the row under the lead says: it names the rest rather than implying
 *  the lead is all of them. */
export function areaSheetOverflowLabel(total: number): string {
  const rest = Math.max(0, total - AREA_SHEET_LEAD_ROWS);
  if (rest <= 0) return "See all on the map";
  return rest === 1 ? "See the other one on the map" : `See the other ${rest} on the map`;
}

/**
 * Whose position a place claim on the map is measured against.
 *
 * "reader" is the person holding the phone, and only a granted browser location
 * earns it. "map" is the camera's own centre, which is all the map knows when
 * no location was given. The two are a different SENTENCE, not a different
 * precision: "179 m away" answers a question about the reader, and a map that
 * was never told where the reader is may not answer it. Every surface that
 * prints a place or a distance takes this rather than assuming the reader.
 */
type MapPlaceOrigin = "reader" | "map";

/** The point row distances are measured from, carried WITH whose point it is,
 *  so a reader-measured row can never be worded as a map-measured one. */
export type AreaDistanceFrom = {
  /** [lng, lat] every row distance is measured from. */
  point: [number, number];
  origin: MapPlaceOrigin;
};

/**
 * One-line distance, direct register, no fake precision.
 *
 * "away" is a distance from the READER, so it needs a granted location behind
 * it. Without one the row names the map centre it was actually measured from.
 * The default is "map" because that is the claim a caller that told us nothing
 * has earned.
 */
function formatAreaDistance(
  km: number,
  origin: MapPlaceOrigin = "map",
): string {
  if (!Number.isFinite(km) || km < 0) return "";
  if (origin === "reader") {
    if (km < 0.1) return "right here";
    if (km < 1) return `${Math.round(km * 1000)} m away`;
    return `${km.toFixed(1)} km away`;
  }
  if (km < 0.1) return "at the map centre";
  if (km < 1) return `${Math.round(km * 1000)} m from map centre`;
  return `${km.toFixed(1)} km from map centre`;
}

/**
 * The comparable price for the selected drink. A contributor's verified pint
 * uses its own observation date rather than the baseline's source and date.
 */
function verifiedPrice(
  venue: Venue,
  lensPrices: ReadonlyMap<string, MapLensPrice> | null,
): { price: number | null; observedAt: string | null } {
  const lensPrice = lensPrices?.get(venue.id);
  const selected = lensPrices === null ? selectedComparableVenuePint(venue) : null;
  const candidatePrice = lensPrices === null
    ? selected ? comparablePint(selected) : null
    : lensPrice ? comparableLensPrice(lensPrice, venue) : null;
  const price = typeof candidatePrice === "number" && Number.isFinite(candidatePrice) && candidatePrice > 0 ? candidatePrice : null;
  const observedAt = selected?.priceObservedAt ?? lensPrice?.observedAt ?? (
    typeof lensPrice?.submittedAt === "number" && Number.isFinite(new Date(lensPrice.submittedAt).getTime())
      ? new Date(lensPrice.submittedAt).toISOString()
      : null
  );
  return { price, observedAt: price === null ? null : observedAt ?? null };
}

function withinRadius(
  centre: { lng: number; lat: number },
  radiusKm: number,
  venue: Venue,
): boolean {
  if (!Number.isFinite(venue.latitude) || !Number.isFinite(venue.longitude)) {
    return false;
  }
  return (
    haversineKm([venue.longitude, venue.latitude], [centre.lng, centre.lat]) <=
    radiusKm
  );
}

export type AreaPubRow = {
  id: string;
  name: string;
  /** Verified price for active drink lens, or null when none is priced yet. */
  price: number | null;
  observedAt?: string | null;
  /** "£5.20" or the honest fail-soft copy — never a fabricated number. */
  priceLabel: string;
  distanceKm: number;
  distanceLabel: string;
};

/**
 * Rank active drink prices inside a ring: priced venues first, cheapest
 * ascending; venues with no verified price follow (nearest to `origin` first)
 * so a thin ring still fills the list honestly rather than hiding pubs. Ties
 * break on name for a stable, deterministic order. Shared by both the modelled
 * area sheet and the ad-hoc locality/borough ring so the two never disagree.
 */
function rankCheapestDrinks(
  centre: { lng: number; lat: number },
  radiusKm: number,
  venues: Venue[],
  origin: [number, number],
  originKind: MapPlaceOrigin,
  limit: number,
  lensPrices: ReadonlyMap<string, MapLensPrice> | null,
  lensCategoryLabel: string,
  lensStatus: CategoryPriceIndexStatus,
): AreaPubRow[] {
  const ranked = venues
    .filter((venue) => withinRadius(centre, radiusKm, venue))
    .map((venue) => ({
      venue,
      ...verifiedPrice(venue, lensPrices),
      distanceKm: haversineKm([venue.longitude, venue.latitude], origin),
    }))
    .sort((left, right) => {
      if (left.price !== null && right.price !== null) {
        return (
          left.price - right.price ||
          left.venue.name.localeCompare(right.venue.name)
        );
      }
      if (left.price !== null) return -1;
      if (right.price !== null) return 1;
      return (
        left.distanceKm - right.distanceKm ||
        left.venue.name.localeCompare(right.venue.name)
      );
    });

  return ranked
    .slice(0, Math.max(0, limit))
    .map(({ venue, price, observedAt, distanceKm }) => ({
      id: venue.id,
      name: venue.name,
      price,
      observedAt,
      priceLabel:
        price !== null
          ? lensPrices === null
            ? formatGbp(price)
            : `${lensCategoryLabel} · ${formatGbp(price)}`
          : lensPrices === null
            ? "no priced pints yet"
            : drinkLensUnknownRowLabel(
                lensCategoryLabel.toLowerCase(),
                lensStatus,
              ),
      distanceKm,
      distanceLabel: formatAreaDistance(distanceKm, originKind),
    }));
}

/**
 * Modelled area's cheapest drinks, measured from `from` — the reader's granted
 * location, or the live map centre when there is none. An unusable point falls
 * back to the area centre, which is a map point, so the fallback also drops any
 * reader claim the caller made: a row may never say "away" from a point we lost.
 */
export function cheapestDrinksInArea(
  area: NightArea,
  venues: Venue[],
  from: AreaDistanceFrom,
  limit: number = AREA_PUB_LIMIT,
  lensPrices: ReadonlyMap<string, MapLensPrice> | null = null,
  lensCategoryLabel: string = "Pint",
  lensStatus: CategoryPriceIndexStatus = "ready",
): AreaPubRow[] {
  const [lng, lat] = from.point;
  const usable = Number.isFinite(lng) && Number.isFinite(lat);
  const origin: [number, number] = usable
    ? [lng, lat]
    : [area.centre.lng, area.centre.lat];
  return rankCheapestDrinks(
    area.centre,
    area.radiusKm,
    venues,
    origin,
    usable ? from.origin : "map",
    limit,
    lensPrices,
    lensCategoryLabel,
    lensStatus,
  );
}

/**
 * Cheapest drinks within a walkable ring of an arbitrary place centroid - a
 * locality or borough a map search flew to that is not a modelled Night Area.
 * Distances are measured from the centroid itself (the place the camera lands
 * on), which is a MAP point and never the reader, so the rows are worded that
 * way with no origin to choose. Returns [] when no priced-or-unpriced venue
 * sits inside the ring, which the sheet renders as its honest "no priced pints
 * nearby yet" line.
 */
export function cheapestDrinksNearPoint(
  center: [number, number],
  venues: Venue[],
  radiusKm: number = LOCALITY_RADIUS_KM,
  limit: number = AREA_PUB_LIMIT,
  lensPrices: ReadonlyMap<string, MapLensPrice> | null = null,
  lensCategoryLabel: string = "Pint",
  lensStatus: CategoryPriceIndexStatus = "ready",
): AreaPubRow[] {
  const [lng, lat] = center;
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return [];
  return rankCheapestDrinks(
    { lng, lat },
    radiusKm,
    venues,
    center,
    "map",
    limit,
    lensPrices,
    lensCategoryLabel,
    lensStatus,
  );
}

/**
 * The Shoreditch pilot cafes inside a ring, in the order and at the figure
 * their pins print (lib/coffeePilot.ts). The coffee lens lists these, not pubs.
 */
export function cheapestCafesNearPoint(
  center: [number, number],
  radiusKm: number,
  cafes: readonly CoffeePilotListRow[],
  placeName: string | null,
): AreaPubRow[] {
  const [lng, lat] = center;
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return [];
  return cafes.flatMap((cafe) => {
    const distanceKm = haversineKm([cafe.lng, cafe.lat], center);
    if (distanceKm > radiusKm) return [];
    const distanceLabel = formatAreaDistance(distanceKm, "map");
    return [{
      id: cafe.id,
      name: cafe.name,
      price: cafe.priceGbp,
      priceLabel: `${coffeePilotDrinkLabel(cafe.drink)} · ${formatGbp(cafe.priceGbp)}`,
      distanceKm,
      distanceLabel: placeName ? distanceLabel.replace("map centre", `${placeName} centre`) : distanceLabel,
    }];
  });
}
