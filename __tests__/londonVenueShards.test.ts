// The London venue layer's decoder, and the fence that keeps it out of every
// pub system: a cafe on this layer may never wear a pub's id, a pub's price
// lane or a pub's label.

import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { UK_BASE_ID_PREFIX } from "@/lib/cityVenueIds";
import {
  LONDON_VENUE_ID_PREFIX,
  LONDON_VENUE_SHARD_VERSION,
  isLondonVenueId,
  londonVenueIdFor,
  parseLondonVenueManifest,
  parseLondonVenueShard,
  parseLondonVenueShardForEntry,
} from "@/lib/londonVenueShards";
import {
  defaultVenueKindVisibility,
  filterVenuesByKind,
  isPubVenueKind,
} from "@/lib/venueKindFilters";
import type { Venue } from "@/lib/venues";
import { defined } from "@/__tests__/helpers/defined";

const CELL = "51.50_-0.25";

const publishedManifestPath = path.join(
  __dirname,
  "..",
  "public",
  "data",
  "london_venues",
  "manifest.json",
);

function shard(rows: unknown[]) {
  return { version: LONDON_VENUE_SHARD_VERSION, cell: CELL, venues: rows };
}

const CAFE = ["n1", "Desk & Bean", "1 Test Road, London", 51.51, -0.12, "cafe"];

describe("the layer stays out of every pub system", () => {
  it("salts its ids apart from the curated and base conventions", () => {
    expect(LONDON_VENUE_ID_PREFIX).not.toBe(UK_BASE_ID_PREFIX);
    expect(isLondonVenueId(londonVenueIdFor("n1"))).toBe(true);
    expect(isLondonVenueId(`${UK_BASE_ID_PREFIX}n1`)).toBe(false);
    expect(isLondonVenueId("venue-123")).toBe(false);
  });

  it("carries no price field of any kind", () => {
    const [venue] = parseLondonVenueShard(shard([CAFE]));
    expect(Object.keys(defined(venue)).sort()).toEqual(["address", "id", "kind", "lat", "lng", "name"]);
  });
});

// The layer as a reader actually receives it: every shipped shard, decoded by
// the real decoder, checked against each current source. A refresh of only
// the drinks layer leaves venue_counts.json at the last all-groups survey.
// Check identities as well as counts to catch swapped or missing pubs.
describe("the shipped London layer", () => {
  const publicRoot = path.join(__dirname, "..", "public");

  function decodeWholeLayer() {
    const manifest = parseLondonVenueManifest(
      JSON.parse(readFileSync(publishedManifestPath, "utf8")),
    );
    expect(manifest).not.toBeNull();
    const venues = [];
    for (const entry of manifest!.shards) {
      const body = JSON.parse(
        readFileSync(path.join(publicRoot, entry.url.slice(1)), "utf8"),
      );
      const decoded = parseLondonVenueShardForEntry(body, entry);
      expect(decoded, `shard ${entry.id} was refused by its own decoder`).not.toBeNull();
      venues.push(...decoded!);
    }
    return venues;
  }

  it("decodes every shard into the census the extraction recorded", () => {
    const venues = decodeWholeLayer();
    const census: Record<string, number> = {};
    for (const venue of venues) census[venue.kind] = (census[venue.kind] ?? 0) + 1;

    const sourceDir = path.join(__dirname, "..", "data", "osm", "uk");
    const snapshot = JSON.parse(readFileSync(path.join(sourceDir, "london_osm_restaurants.json"), "utf8")) as { venues: { osmId: string }[] };
    const expectedById = new Map<string, string>();
    const id = (osmId: string) => londonVenueIdFor(osmId.replace(/^([nwr])[a-z]*\//, "$1"));
    for (const row of snapshot.venues) expectedById.set(id(row.osmId), "restaurant");
    for (const group of ["drink", "food", "work"]) {
      const national = JSON.parse(readFileSync(path.join(sourceDir, `uk_osm_venues_${group}.json`), "utf8")) as {
        venues: { osmId: string; kind: string; lat: number; lng: number }[];
      };
      for (const row of national.venues) {
        if (row.kind === "restaurant" || row.lat < 51.28 || row.lat > 51.7 || row.lng < -0.53 || row.lng > 0.34) continue;
        // The dedicated restaurant survey wins, then drink, food and work in order.
        const key = id(row.osmId);
        if (!expectedById.has(key)) expectedById.set(key, row.kind);
      }
    }
    expect(new Map(venues.map((venue) => [venue.id, venue.kind]))).toEqual(expectedById);
    const published = JSON.parse(readFileSync(publishedManifestPath, "utf8")) as {
      countsByKind: Record<string, number>; generatedFrom: { count: number };
    };
    expect(census).toEqual(published.countsByKind);
    expect(census.restaurant).toBe(snapshot.venues.length);
    expect(venues.length).toBe(published.generatedFrom.count);
    // Ids are unique across the whole layer: a cell id formatted to too few
    // decimals used to collapse cells onto one another and merge their rows.
    expect(new Set(venues.map((venue) => venue.id)).size).toBe(venues.length);
  });

  it("offers the curated map filter its pub kinds and nothing else", () => {
    const venues = decodeWholeLayer();
    const shown = filterVenuesByKind(
      venues as unknown as Venue[],
      defaultVenueKindVisibility("london"),
    );
    const shownKinds = new Set(shown.map((venue) => venue.kind));
    // A club shows and hides with the bars (`curatedVenueKind`). Every other
    // kind the OSM widening added stays out of the curated view, and nothing
    // but a pub answers the pub predicate.
    expect([...shownKinds].sort()).toEqual(["bar", "club", "food", "pub", "restaurant"]);
    for (const venue of venues) {
      if (isPubVenueKind(venue.kind)) expect(venue.kind).toBe("pub");
    }
    expect(shown.length).toBeLessThan(venues.length);
  });
});
