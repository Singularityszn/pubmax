import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  buildCultureOpener,
  CULTURE_CRAWL_CHIP_IDS,
  CULTURE_CRAWL_CHIPS,
  CULTURE_WAYPOINT_MAX_KM,
  CULTURE_WAYPOINT_NONE_NOTE,
  isCultureCrawlChipId,
  selectCultureWaypoint,
} from "@/lib/cultureCrawl";
import { getNightArea } from "@/lib/nightAreas";
import { normalizePois, type Poi } from "@/lib/pois";
import { parsePlanOccasionIdFromSearch } from "@/lib/planOccasionIds";
import { parsePlanDescribeFromSearch, planOccasionHref, SOFT_PLAN_OCCASION_IDS } from "@/lib/planOccasion";

const LONDON_POIS: Poi[] = normalizePois(
  JSON.parse(readFileSync(join(process.cwd(), "public/data/london_pois.json"), "utf8")),
);

describe("Culture Crawl chips", () => {
  it("keeps a closed id set that never collides with the soft occasions", () => {
    expect(CULTURE_CRAWL_CHIP_IDS).toEqual([
      "gallery-pint",
      "market-kebab",
      "river-historic",
      "sights-quiet",
    ]);
    expect(CULTURE_CRAWL_CHIPS.map((chip) => chip.id)).toEqual([...CULTURE_CRAWL_CHIP_IDS]);
    for (const id of CULTURE_CRAWL_CHIP_IDS) {
      expect(SOFT_PLAN_OCCASION_IDS).not.toContain(id as never);
      expect(isCultureCrawlChipId(id)).toBe(true);
    }
    expect(isCultureCrawlChipId("gallery")).toBe(false);
    expect(isCultureCrawlChipId(null)).toBe(false);
  });
});

describe("Culture Crawl prefill queries", () => {

  it("round-trips every chip through the plan deep link", () => {
    for (const chip of CULTURE_CRAWL_CHIPS) {
      expect(planOccasionHref(chip.id, { src: "tonight-culture" })).toBe(
        `/plan?occasion=${chip.id}&src=tonight-culture`,
      );
      expect(parsePlanDescribeFromSearch(`?occasion=${chip.id}`)).toBe(chip.query);
      expect(parsePlanDescribeFromSearch(`?describe=${encodeURIComponent(chip.query)}`)).toBe(
        chip.query,
      );
    }
    expect(parsePlanDescribeFromSearch("?occasion=gallery")).toBeNull();
    expect(parsePlanDescribeFromSearch("?describe=gallery%20then%20a%20pint%20in%20Soho")).toBeNull();
  });
});

describe("Culture waypoint selection", () => {

  it("refuses a POI beyond the walk budget rather than reaching for it", () => {
    const far: Poi[] = [
      { id: "market-far", name: "Far Market", category: "market", coordinates: [-0.3, 51.5] },
    ];
    expect(selectCultureWaypoint(far, ["market"], { lat: 51.5, lng: -0.1 })).toBeNull();
    expect(CULTURE_WAYPOINT_MAX_KM).toBeLessThanOrEqual(1.5);
  });
});

describe("Culture opener honesty", () => {

  it("says it found nothing rather than substituting a nearest anything", () => {
    const opener = buildCultureOpener({
      query: "gallery then a pint in Soho for 2",
      pois: [{ id: "park-x", name: "Some Park", category: "park", coordinates: [-0.134, 51.511] }],
      origin: { lat: 51.511, lng: -0.134 },
    });
    expect(opener?.waypoint).toBeNull();
    expect(opener?.note).toBe(CULTURE_WAYPOINT_NONE_NOTE);
  });

  it("never emits a price, an hour or an era beside a waypoint", () => {
    const opener = buildCultureOpener({
      query: "market wander then a kebab in Camden for 3",
      pois: LONDON_POIS,
      origin: getNightArea("camden").centre,
    });
    // The note is allowed to NAME what is missing; the waypoint may not carry it.
    const serialized = JSON.stringify(opener?.waypoint);
    expect(serialized).not.toMatch(/price|pence|opensAt|closesAt|hours|era|admission|listed|free/i);
  });
});

describe("parsePlanOccasionIdFromSearch", () => {
  it("answers a closed occasion id", () => {
    expect(parsePlanOccasionIdFromSearch("?occasion=quiet")).toBe("quiet");
    expect(parsePlanOccasionIdFromSearch("?occasion=gallery-pint")).toBe("gallery-pint");
  });
});
