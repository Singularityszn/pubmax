// The committed London restaurant pack is a projection of the committed London
// venue shards. These fences read the shipped files, not a fixture: a pack cut
// from an older shard generation, or one that lost a restaurant, is how the map
// would stop drawing restaurants with nothing saying so.

import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  LONDON_RESTAURANT_PACK_PATH,
  londonRestaurantsPassingMapFilters,
  parseLondonRestaurantPack,
} from "@/lib/londonRestaurants";
import { SEED_BOROUGH_CAMPAIGN } from "@/lib/boroughCoverageStatus";
import { londonVenueIdFor } from "@/lib/londonVenueShards";
import { rowsFromSlimPayload } from "@/lib/slimPayload";
import { slimVenuesToPins } from "@/lib/slimPins";
import { initialFilters } from "@/lib/venues";
import type { SlimVenue } from "@/lib/venuesSlim";

const PUBLIC = path.join(__dirname, "..", "public");

function readJson(relative: string): unknown {
  return JSON.parse(readFileSync(path.join(PUBLIC, relative), "utf8"));
}

const restaurantManifest = readJson(LONDON_RESTAURANT_PACK_PATH) as {
  urlPrefix: string; count: number; shards: { id: string; count: number }[];
};
const chunks = restaurantManifest.shards.map((entry) => readJson(`${restaurantManifest.urlPrefix}${entry.id}.json`)) as {
  layer: string; count: number; venues: unknown[][];
}[];
const committedPack = { ...chunks[0], count: restaurantManifest.count, venues: chunks.flatMap((chunk) => chunk.venues) };

describe("the committed London restaurant pack", () => {
  it("decodes in full on the map, under its read budget", () => {
    const restaurants = parseLondonRestaurantPack(committedPack);
    expect(restaurants).not.toBeNull();
    expect(restaurants).toHaveLength(committedPack.count);
    expect(restaurants?.[0]?.id).toBe(londonVenueIdFor(String(committedPack.venues[0]?.[0])));
    for (const entry of restaurantManifest.shards) {
      expect(readFileSync(path.join(PUBLIC, `${restaurantManifest.urlPrefix}${entry.id}.json`)).byteLength).toBeLessThanOrEqual(192 * 1024);
    }
  });
});

describe("the borough coverage links", () => {
  it("each show restaurants in the area they name, beside the committed curated pins", () => {
    const restaurants = parseLondonRestaurantPack(committedPack) ?? [];
    const curated = slimVenuesToPins(
      (rowsFromSlimPayload(readJson("data/venues_slim.json")) ?? []) as SlimVenue[],
    );
    expect(curated.length).toBeGreaterThan(1000);
    for (const { mapQuery } of SEED_BOROUGH_CAMPAIGN) {
      const query = mapQuery.toLowerCase();
      const shown = londonRestaurantsPassingMapFilters(restaurants, {
        filters: { ...initialFilters, query: mapQuery },
        savedOnly: false,
        nearMe: null,
        selectedVenueId: "",
        curated,
      });
      const byOwnFields = shown.filter((place) =>
        [place.name, place.address, place.borough].some((field) =>
          field.toLowerCase().includes(query),
        ),
      );
      expect(shown.length, mapQuery).toBeGreaterThanOrEqual(5);
      expect(shown.length, mapQuery).toBeGreaterThan(byOwnFields.length);
      expect(shown.length, mapQuery).toBeLessThan(restaurants.length / 2);
    }
  });
});
