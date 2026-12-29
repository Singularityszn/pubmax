// The Shoreditch coffee pilot as the map reads it: the hand-checked rows in
// `data/coffee_pilot/shoreditch.json` joined to the cafes they name on the
// London venue layer.
//
// PURE and browser-safe. `scripts/lib/coffeePilotRows.mjs` is the data gate
// that holds the file to its rules at build time; this module only reads what
// passed. Three rules ride with it:
//
// 1. A DRINK IS A FACT OF ITS OWN. Flat white, latte and matcha latte are three
//    prices, each with its own page and day. Nothing here folds them into one
//    "coffee" figure.
// 2. THE PILOT NEVER BECOMES PINT AUTHORITY. A cafe is a `venue-osm-` id, which
//    no price band, pin band, cheapest bucket or Pint Index reads.
// 3. AN ABSENT DRINK STAYS ABSENT. A cafe whose page did not state a matcha
//    latte has no matcha latte row, and no copy here says it costs nothing.

import { formatGbp } from "@/lib/formatGbp";
import type { LondonVenue } from "@/lib/londonVenueShards";
import type { CategoryPriceIndexStatus } from "@/lib/mapExperienceLens";
import type { MapBounds, ShardEntry } from "@/lib/slimShards";
import {
  COFFEE_PILOT_BOX,
  COFFEE_PILOT_DRINKS,
} from "@/scripts/lib/coffeePilotArea.mjs";

export type CoffeePilotDrink = (typeof COFFEE_PILOT_DRINKS)[number];

export const COFFEE_PILOT_PATH = "/data/coffee-pilot.json";

/** One named drink at one cafe, with the page that stated it and the day. */
type CoffeePilotPrice = {
  drink: CoffeePilotDrink;
  priceGbp: number;
  sourceUrl: string;
  /** `YYYY-MM-DD`, the day a person read the page. */
  observedAt: string;
};

export type CoffeePilotRow = CoffeePilotPrice & { venueId: string };

/** Where the map's read of the pilot stands. */
export type CoffeePilotStatus = "idle" | "loading" | "ready" | "failed";

/** A pilot cafe on the map. `prices` is in COFFEE_PILOT_DRINKS order. */
export type CoffeePilotCafe = {
  id: string;
  name: string;
  /** OSM address, or "" when the layer has none. Never invented. */
  address: string;
  lat: number;
  lng: number;
  prices: CoffeePilotPrice[];
};

/**
 * THE ONE ANSWER to "which coffee prices may show under this cap". A drink over
 * the cap shows nowhere: not on the pin, in a list or in the sheet. A cafe with
 * no drink left at or under the cap drops. With no cap, every cafe stays whole.
 */
export function filterCoffeePilotCafes(cafes: CoffeePilotCafe[], maxPence: number | null): CoffeePilotCafe[] {
  if (maxPence === null) return cafes;
  return cafes.flatMap((cafe) => {
    const prices = cafe.prices.filter((price) => Math.round(price.priceGbp * 100) <= maxPence);
    if (prices.length === 0) return [];
    return [prices.length === cafe.prices.length ? cafe : { ...cafe, prices }];
  });
}

/** The cafes inside the map's settled view, in their given order. No view yet means none in view. */
export function coffeePilotCafesInView<T extends { lng: number; lat: number }>(
  cafes: readonly T[],
  bounds: MapBounds | null,
): T[] {
  if (!bounds) return [];
  return cafes.filter(
    (cafe) =>
      cafe.lng >= bounds.west &&
      cafe.lng <= bounds.east &&
      cafe.lat >= bounds.south &&
      cafe.lat <= bounds.north,
  );
}

/** The pilot read, worded as the drink lens's status, so a list never calls a read in flight empty. */
export function coffeePilotLensStatus(status: CoffeePilotStatus): CategoryPriceIndexStatus {
  if (status === "ready") return "ready";
  return status === "failed" ? "degraded" : "loading";
}

/** A cafe as a list row: the figure and drink its pin prints, cheapest first. */
export type CoffeePilotListRow = {
  id: string;
  name: string;
  lng: number;
  lat: number;
  priceGbp: number;
  drink: CoffeePilotDrink;
};

/** The lists read the pin's own figure, so a row never disagrees with its pin. */
export function coffeePilotListRows(cafes: readonly CoffeePilotCafe[]): CoffeePilotListRow[] {
  return cafes
    .flatMap((cafe) => {
      const lead = cafe.prices[0];
      return lead
        ? [{ id: cafe.id, name: cafe.name, lng: cafe.lng, lat: cafe.lat, priceGbp: lead.priceGbp, drink: lead.drink }]
        : [];
    })
    .sort(
      (left, right) =>
        left.priceGbp - right.priceGbp ||
        left.name.localeCompare(right.name) ||
        left.id.localeCompare(right.id),
    );
}

/** The London venue shards that can hold a pilot cafe. */
export function coffeePilotShards(shards: readonly ShardEntry[]): ShardEntry[] {
  return shards.filter((shard) => {
    const [west, south, east, north] = shard.bbox;
    return (
      east >= COFFEE_PILOT_BOX.lngMin &&
      west <= COFFEE_PILOT_BOX.lngMax &&
      north >= COFFEE_PILOT_BOX.latMin &&
      south <= COFFEE_PILOT_BOX.latMax
    );
  });
}

/**
 * Join the rows to the cafes they name. A row whose id is not a cafe on the
 * layer is dropped: the pin needs the layer's position and name, and a row
 * the layer cannot place is not one the map can honestly draw.
 */
export function coffeePilotCafes(
  rows: readonly CoffeePilotRow[],
  venues: readonly LondonVenue[],
): CoffeePilotCafe[] {
  const cafes = new Map<string, LondonVenue>();
  for (const venue of venues) {
    if (venue.kind === "cafe") cafes.set(venue.id, venue);
  }
  const byId = new Map<string, CoffeePilotCafe>();
  for (const row of rows) {
    const venue = cafes.get(row.venueId);
    if (!venue) continue;
    let cafe = byId.get(venue.id);
    if (!cafe) {
      cafe = {
        id: venue.id,
        name: venue.name,
        address: venue.address,
        lat: venue.lat,
        lng: venue.lng,
        prices: [],
      };
      byId.set(venue.id, cafe);
    }
    if (cafe.prices.some((price) => price.drink === row.drink)) continue;
    cafe.prices.push({
      drink: row.drink,
      priceGbp: row.priceGbp,
      sourceUrl: row.sourceUrl,
      observedAt: row.observedAt,
    });
  }
  for (const cafe of byId.values()) {
    cafe.prices.sort(
      (left, right) =>
        COFFEE_PILOT_DRINKS.indexOf(left.drink) - COFFEE_PILOT_DRINKS.indexOf(right.drink),
    );
  }
  return [...byId.values()].sort((left, right) => left.name.localeCompare(right.name, "en-GB"));
}

/**
 * The figure a cafe's pin prints: its first drink in menu order, NAMED. A flat
 * white is the comparison the pilot was built for, so it leads wherever the
 * page stated one; a cafe that only listed a matcha latte says so rather than
 * borrowing a coffee it never priced.
 */
export function coffeePilotPinLabel(cafe: CoffeePilotCafe): string | null {
  const lead = cafe.prices[0];
  if (!lead) return null;
  return `${formatGbp(lead.priceGbp)} ${lead.drink}`;
}

/** The drink's name as a row heading: "Flat white". */
export function coffeePilotDrinkLabel(drink: CoffeePilotDrink): string {
  return drink.charAt(0).toUpperCase() + drink.slice(1);
}

/** Pilot cafes as the map's `coffee-pilot` source. */
export function coffeePilotToGeoJSON(
  cafes: readonly CoffeePilotCafe[],
): GeoJSON.FeatureCollection<GeoJSON.Point> {
  return {
    type: "FeatureCollection",
    features: cafes.flatMap((cafe) => {
      const label = coffeePilotPinLabel(cafe);
      const lead = cafe.prices[0];
      if (!label || !lead) return [];
      return [
        {
          type: "Feature" as const,
          geometry: { type: "Point" as const, coordinates: [cafe.lng, cafe.lat] },
          properties: { id: cafe.id, name: cafe.name, label, figureGbp: lead.priceGbp, drink: lead.drink },
        },
      ];
    }),
  };
}
