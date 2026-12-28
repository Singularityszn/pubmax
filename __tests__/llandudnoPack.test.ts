import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { CITIES, listEnabledCities } from "@/lib/cities";
import { buildCityChooserSearchResults } from "@/lib/cityChooserSearch";
import { curatedCrawlsForCity } from "@/lib/cityCuratedCrawls";
import { landmarksForCityAsync } from "@/lib/cityStoryCatalog.async";
import { storyBandsForCity } from "@/lib/cityStoryBands";
import {
  CITY_VENUE_ID_PREFIX,
} from "@/lib/cityVenueIds";
import { parseUkPlaceIndex } from "@/lib/ukPlaceSearch";
import { rowsFromSlimPayload } from "@/lib/slimPayload";
import { CITIES as CITY_OSM_DEFINITIONS } from "../scripts/fetch_city_osm_pubs.mjs";

const ROOT = process.cwd();

type SlimRow = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  cheapestPrice: number | null;
  borough: string;
  filterHints?: { searchText?: string };
};

const SLIM = (rowsFromSlimPayload(
  JSON.parse(
    readFileSync(
      join(ROOT, "public", "data", "cities", "llandudno", "venues_slim.json"),
      "utf8",
    ),
  ),
) ?? []) as SlimRow[];

const ESTATE_COVERAGE_PATH = join(
  ROOT,
  "public",
  "data",
  "cities",
  "llandudno",
  "estate_coverage.json",
);
const ESTATE_COVERAGE = JSON.parse(readFileSync(ESTATE_COVERAGE_PATH, "utf8")) as {
  version: number;
  city: string;
  observedAt: string;
  estates: Array<{
    id: string;
    venues: Array<{
      cityVenueId: string;
      name: string;
      prices: unknown[];
      source: { url: string; licence: string };
      observedAt: string;
      priceCheck?: {
        status: string;
        observedAt: string;
        source: { url: string; licence: string };
      };
    }>;
    priceUpdates: unknown[];
    coverageCheck?: {
      status: string;
      observedAt: string;
      source: { url: string; licence: string };
    };
  }>;
};

const PLACES = parseUkPlaceIndex(
  JSON.parse(
    readFileSync(join(ROOT, "public", "data", "uk_base", "places.json"), "utf8"),
  ),
);

describe("Llandudno curated pack", () => {
  it("ships dated pints from Guinndex and branch-specific Pintchecker menus", () => {
    const shipped = (JSON.parse(
      readFileSync(join(ROOT, "public", "data", "cities", "llandudno", "venues_slim.json"), "utf8"),
    ) as { rows: SlimRow[] }).rows;
    const priced = shipped.filter((row) => row.cheapestPrice !== null);
    expect(priced.length).toBeGreaterThanOrEqual(8);
    expect(priced).toContainEqual(
      expect.objectContaining({
        id: "venue-lla-cvur9c",
        name: "The Queen Victoria",
        cheapestPrice: 5.85,
        cheapestPint: "Guinness",
        measure: "pint",
        priceSource: "Guinndex",
        priceObservedAt: "2026-04-11",
      }),
    );
    expect(priced).toContainEqual(expect.objectContaining({ name: "The Picture House", id: "venue-lla-z02gvk", cheapestPrice: 1.99, cheapestPint: "Bud Light", priceSource: "Pintchecker", priceObservedAt: "2026-12-27" }));
    expect(priced).toContainEqual(expect.objectContaining({ name: "The Palladium", id: "venue-lla-g00u76", cheapestPrice: 1.99, cheapestPint: "Bud Light", priceSource: "Pintchecker", priceObservedAt: "2026-12-27" }));
    for (const row of priced) {
      expect(row).toMatchObject({
        measure: "pint", priceObservedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      });
    }
  });

  it("ships estate coverage with honest price and source states", async () => {
    expect(ESTATE_COVERAGE).toMatchObject({ version: 1, city: "llandudno" });
    expect(Number.isFinite(Date.parse(ESTATE_COVERAGE.observedAt))).toBe(true);

    const byEstate = new Map(ESTATE_COVERAGE.estates.map((estate) => [estate.id, estate]));
    const wetherspoon = byEstate.get("wetherspoon");
    expect(wetherspoon?.venues).toHaveLength(1);
    expect(wetherspoon?.venues[0]).toMatchObject({
      cityVenueId: "venue-lla-g00u76",
      name: "The Palladium",
      prices: [],
    });
    expect(wetherspoon?.venues[0]?.source.url).toMatch(/^https:\/\//);
    expect(wetherspoon?.venues[0]?.source.licence).toBeTruthy();
    expect(wetherspoon?.venues[0]?.priceCheck).toMatchObject({
      status: "not-published-on-web",
    });
    expect(wetherspoon?.priceUpdates).toEqual([]);

    for (const id of ["greene-king", "mitchells-butlers"]) {
      const estate = byEstate.get(id);
      expect(estate?.venues).toEqual([]);
      expect(estate?.priceUpdates).toEqual([]);
      expect(estate?.coverageCheck).toMatchObject({
        status: "no-venues-in-scope",
      });
      expect(estate?.coverageCheck?.source.url).toMatch(/^https:\/\//);
      expect(estate?.coverageCheck?.source.licence).toBeTruthy();
    }

    for (const estate of ESTATE_COVERAGE.estates) {
      for (const venue of estate.venues) {
        expect(Number.isFinite(Date.parse(venue.observedAt))).toBe(true);
        if (venue.priceCheck) {
          expect(Number.isFinite(Date.parse(venue.priceCheck.observedAt))).toBe(true);
          expect(venue.priceCheck.source.url).toMatch(/^https:\/\//);
          expect(venue.priceCheck.source.licence).toBeTruthy();
        }
      }
      if (estate.coverageCheck) {
        expect(Number.isFinite(Date.parse(estate.coverageCheck.observedAt))).toBe(true);
      }
    }
  });

  it("hands every promoted pub's base row to its curated pin, so nothing double-pins", async () => {
    const manifest: { urlPrefix: string; shards: Array<{ id: string }> } =
      JSON.parse(
        readFileSync(
          join(ROOT, "public", "data", "uk_base", "manifest.json"),
          "utf8",
        ),
      );
    const owners = new Set<string>();
    for (const shard of manifest.shards) {
      const body: { pubs: Array<[string, string, string, number, number, string]> } =
        JSON.parse(
          readFileSync(
            join(
              ROOT,
              "public",
              manifest.urlPrefix.replace(/^\//, "").replace(/\/$/, ""),
              `${shard.id}.json`,
            ),
            "utf8",
          ),
        );
      for (const row of body.pubs) {
        if (row[5].startsWith("venue-lla-")) owners.add(row[5]);
      }
    }
    expect(owners.size).toBe(SLIM.length);
    for (const row of SLIM) expect(owners.has(row.id)).toBe(true);
  });

  it("claims no editorial it does not ship, and no London fallthrough", async () => {
    expect(await landmarksForCityAsync("llandudno")).toEqual([]);
    expect(storyBandsForCity("llandudno")).toEqual([]);
    expect(curatedCrawlsForCity("llandudno")).toEqual([]);
    expect(CITIES.llandudno.poisPath).toBeNull();
    expect(CITIES.llandudno.transitLinesPath).toBeNull();
  });
});

describe("Llandudno place search", () => {
  it("lands the shipped index's Llandudno on the curated map", async () => {
    const [first] = buildCityChooserSearchResults(
      "Llandudno",
      listEnabledCities(),
      PLACES,
    );
    expect(first).toMatchObject({
      kind: "curated",
      name: "Llandudno",
      href: "/map/llandudno",
      cityId: "llandudno",
    });
  });
});

describe("city id tables", () => {
  it("agree on every pack's venue-id prefix", async () => {
    // The prefix is written down twice: the builder salts venue ids with it and
    // the app reads a venue id back to its city with it. A pack whose two
    // spellings disagreed would ship pins no surface could place.
    for (const [cityId, definition] of Object.entries(CITY_OSM_DEFINITIONS)) {
      expect(
        CITY_VENUE_ID_PREFIX[cityId as keyof typeof CITY_VENUE_ID_PREFIX],
        `${cityId} prefix`,
      ).toBe(definition.shortPrefix);
    }
  });
});
