import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { readOsmOpeningHours, parseOsmOpeningHours } from "@/lib/osmOpeningHours";
import { osmPubFactsFromRow, osmPubFactsView, type OsmPubFacts } from "@/lib/osmPubFacts";
import { osmFactsForOsmIds } from "@/lib/osmPubFacts.server";
import { OSM_PUB_FACTS_TRACING_INCLUDE } from "@/lib/osmPubFactsFile.mjs";

const PACK_PATH = path.join(process.cwd(), OSM_PUB_FACTS_TRACING_INCLUDE);
const pack = JSON.parse(readFileSync(PACK_PATH, "utf8"));

describe("osmFactsForOsmIds", () => {
  it("keeps a redrawn pub's source identity even when both OSM ids arrive", async () => {
    const former = "way/775813753";
    const current = "node/14321457957";
    const source = pack.rows.find((row: OsmPubFacts) => row.osmId === current);
    expect(source?.readOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const facts = await osmFactsForOsmIds([former]);
    expect(facts).toMatchObject({ osmId: current, liveSport: "yes", readOn: source.readOn });
    expect(await osmFactsForOsmIds([former, current])).toEqual(facts);
    expect(await osmFactsForOsmIds([former, "way/479277796"])).toBeNull();
  });

  it("shows neither when two of a venue's OSM ids both state facts", async () => {
    const [first, second] = pack.rows;
    expect(await osmFactsForOsmIds([first.osmId, second.osmId])).toBeNull();
    expect(await osmFactsForOsmIds([first.osmId, "node/1"])).toMatchObject({ osmId: first.osmId });
  });
});

describe("readOsmOpeningHours", () => {
  it("states only the days the string names; open state still reads an unnamed day as closed", () => {
    expect(readOsmOpeningHours("Mo-Fr 12:00-23:00; Su off")).toEqual({
      1: [{ opens: "12:00", closes: "23:00" }],
      2: [{ opens: "12:00", closes: "23:00" }],
      3: [{ opens: "12:00", closes: "23:00" }],
      4: [{ opens: "12:00", closes: "23:00" }],
      5: [{ opens: "12:00", closes: "23:00" }],
      0: [],
    });
    expect(parseOsmOpeningHours("Mo-Fr 12:00-23:00")?.[6]).toEqual([]);
  });

  it("reads nothing from a string with a rule it does not know", () => {
    expect(readOsmOpeningHours("Mo-Su 12:00-23:00; PH off")).toBeNull();
    expect(readOsmOpeningHours("12:00-23:00")).toBeNull();
    expect(readOsmOpeningHours("Mo-Sa 11:23:00; Su 12:00-22:00")).toBeNull();
  });

  it("reads nothing when one day list mixes a known day with a token it does not know", () => {
    // The committed pack states these. Keeping `Su` and dropping `PH` would
    // print a Sunday-only table and hide the public-holiday hours.
    const mixed: Record<string, string> = {
      "way/164010931": "Mo-Sa 12:00-23:00; Su,PH 12:00-19:00",
      "way/300860985": "Mo-Sa 12:00-23:00; Su, PH 12:00-22:00",
      // Ghost Whale, Atlantic Road, SW9.
      "node/11006274641": "Mo 16:00-20:00; Tu 16:00-21:00; We 16:00-23:00; Th-Sa 12:00-23:00; Su,PH 12:00-20:00",
    };
    for (const [osmId, openingHours] of Object.entries(mixed)) {
      expect(pack.rows.find((row: OsmPubFacts) => row.osmId === osmId)?.openingHours).toBe(openingHours);
      expect(readOsmOpeningHours(openingHours)).toBeNull();
      expect(parseOsmOpeningHours(openingHours)).toBeNull();
      const view = osmPubFactsView({ osmId, readOn: "2026-10-05", openingHours });
      expect(view?.hours).toBeNull();
      expect(view?.hoursRaw).toBe(openingHours);
    }
    expect(readOsmOpeningHours("Mo-Sa 12:00-23:00; Su,PH off")).toBeNull();
    expect(readOsmOpeningHours("Mo,Xx 12:00-23:00")).toBeNull();
  });
});

describe("osmPubFactsView", () => {
  const base: OsmPubFacts = { osmId: "node/1", readOn: "2026-10-05" };

  it("names who runs the pub, and drops a brewery value that names no brewery", () => {
    expect(osmPubFactsView({ ...base, operator: "Stonegate", brand: "Slug & Lettuce", brewery: "yes;various" })?.ownership).toEqual([
      { label: "Operator", value: "Stonegate" },
      { label: "Brand", value: "Slug & Lettuce" },
      { label: "Brewery", value: "Various" },
    ]);
    expect(osmPubFactsView({ ...base, brewery: "yes" })).toBeNull();
  });

  it("keeps the former Two Brewers operator off the Dark Horse in Croydon", () => {
    const pub = { osmId: "node/603263788", readOn: "2026-12-15" };
    const former = { ...pub, operator: "Shepherd Neame", brand: "Shepherd Neame" };
    expect(osmPubFactsFromRow(former)).toEqual(former);
    expect(osmPubFactsView(former)).toBeNull();
    expect(osmPubFactsView({ ...former, dog: "yes" })?.ownership).toEqual([]);
    expect(osmPubFactsView({ ...former, osmId: "node/1" })?.ownership).toHaveLength(2);
    expect(osmPubFactsView({ ...pub, operator: "New operator" })?.ownership).toEqual([
      { label: "Operator", value: "New operator" },
    ]);
  });
});
