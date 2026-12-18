import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { canonicalizeDataset } from "@/scripts/lib/venueCanonicalization.mjs";
import { osmFactsForOsmIds } from "@/lib/osmPubFacts.server";
import { venueOsmIds } from "@/lib/venueIndex";
import { lookupCanonicalVenueWithOsm } from "@/lib/venueIndexOsm";
import { buildOsmPubFacts, formerOperatorSites } from "@/scripts/build_osm_pub_facts.mjs";

const root = path.resolve(__dirname, "..");
const read = (file: string) => JSON.parse(readFileSync(path.join(root, "public/data", file), "utf8"));

describe("merged venue pins", () => {
  it.each([
    ["venue-1qxsjqv", "venue-1tmmi9v"],
    ["venue-1i5w333", "venue-10paqy"],
    ["food-duck-waffle", "restaurant-duck-and-waffle"],
    ["venue-e0phsw", "venue-1f5ygjb"],
    ["venue-1h7w6h3", "venue-1sv40c8"],
    ["venue-1nxu3kq", "venue-ef5fl6"],
    ["venue-mbs1zh", "venue-cze06l"],
    ["venue-17r9lzv", "venue-44kfjo"],
  ])("emits only the canonical pin for %s", (former, canonical) => {
    const aliases = read("venue_id_aliases.json").aliases;
    const rows = read("venues_slim.json").rows as { id: string }[];
    expect(aliases[former]).toBe(canonical);
    expect(rows.filter((row) => row.id === former || row.id === canonical).map((row) => row.id)).toEqual([canonical]);
  });

  it("gives the Piano bar's OSM pin to the venue its record merged into", () => {
    const prefix = read("uk_base/manifest.json").urlPrefix.replace(/^\/data\//, "");
    const rows = read(`${prefix}51.25_-0.50.json`).pubs as unknown[][];
    expect(rows.find((row) => row[0] === "n11809363657")?.[5]).toBe("venue-cze06l");
  });

  it("clears the former Wetherspoon website on the OSM record", () => {
    const osm = {
      pub_name: "The Miller's Well", address: "419-423, Barking Road, London, E6 2JX",
      latitude: 51.5334728, longitude: 0.0563692, pub_key: "056d728c33c8",
      website: "https://www.jdwetherspoon.com/pubs/all-pubs/england/london/the-millers-well-east-ham",
    };
    expect(canonicalizeDataset([osm]).rows[0]?.website).toBe("");
  });

  it("drops the OSM brand of the operator that left The Millers Well, and keeps its other facts", () => {
    const millersWell = {
      type: "node", id: 333279289, lat: 51.5334728, lon: 0.0563692,
      tags: { amenity: "pub", name: "The Miller's Well", brand: "Wetherspoon", operator: "JD Wetherspoon", real_ale: "yes" },
    };
    const otherSpoons = {
      type: "node", id: 1, lat: 51.52, lon: 0.06, tags: { amenity: "pub", name: "The Hope", brand: "Wetherspoon" },
    };
    const pack = buildOsmPubFacts(
      [{ timestamp: "2026-10-05T22:52:59Z", elements: [millersWell, otherSpoons] }],
      undefined,
      [{ lat: 51.5335, lng: 0.0563085, operator: "J D Wetherspoon" }],
    );
    expect(pack.rows).toEqual([
      { osmId: "node/1", readOn: "2026-10-05", brand: "Wetherspoon" },
      { osmId: "node/333279289", readOn: "2026-10-05", realAle: "yes" },
    ]);
  });

  it("serves The Millers Well's sheet no Wetherspoon brand from the committed OSM facts", async () => {
    const lookup = await lookupCanonicalVenueWithOsm("venue-1i5w333");
    expect(lookup.status).toBe("found");
    if (lookup.status !== "found") return;
    expect(lookup.canonicalId).toBe("venue-10paqy");
    const facts = await osmFactsForOsmIds(venueOsmIds(lookup.venue));
    expect(facts).toMatchObject({ osmId: "node/333279289", realAle: "yes" });
    expect(facts?.brand).toBeUndefined();
    expect(facts?.operator).toBeUndefined();
  });

  it("reads the departed operator from the superseded Millers Well price row", () => {
    expect(formerOperatorSites(read("pint_prices_app_dataset.json"))).toContainEqual(
      { lat: 51.5335, lng: 0.0563085, operator: "J D Wetherspoon" },
    );
  });

  it.each(["venues_slim.json", "venues_slim.cell.51.525_0.050.json"])("retains Miller's Well outdoor evidence in %s", (file) => {
    const venue = read(file).rows.find((row: { id: string }) => row.id === "venue-10paqy");
    expect(venue?.filterHints.outdoorSeating).toEqual([true, "OpenStreetMap", "2026-12-15"]);
  });
});
