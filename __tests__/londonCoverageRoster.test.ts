import { resolve } from "node:path";
import { afterEach, expect, it, vi } from "vitest";

import { readCoverageInputs } from "@/scripts/harvest/uk-prices/londonCoverageRoster";

const fixtures = vi.hoisted(() => new Map<string, string>());
vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    readFileSync: (...args: Parameters<typeof actual.readFileSync>) =>
      fixtures.get(String(args[0])) ?? actual.readFileSync(...args),
  };
});
afterEach(() => fixtures.clear());

it("counts and selects uncurated venues using their published base IDs", () => {
  const pubs = Array.from({ length: 100 }, (_, index) => ({
    osmId: `way/${index + 1}`, name: `Pub ${index + 1}`, amenity: "pub", lat: 51.5, lng: -0.1,
    address: `${index + 1} Test Street`, website: `https://pub${index + 1}.example.com`,
  }));
  const store = (path: string, value: unknown) => fixtures.set(resolve(path), JSON.stringify(value));
  store("data/osm/uk/uk_osm_pubs.json", { pubs });
  store("data/london_boroughs_simplified.json", { features: [{
    properties: { name: "Camden" },
    geometry: { type: "Polygon", coordinates: [[[-1, 51], [1, 51], [1, 52], [-1, 52], [-1, 51]]] },
  }] });
  store("public/data/uk_prices/rows.json", [
    { venueId: "venue-uk-w1", standing: "menu", category: "beer", priceGbp: 6 },
  ]);
  store("public/data/uk_base/manifest.json", { urlPrefix: "/data/uk_base", shards: [{ id: "test" }] });
  store("public/data/uk_base/test.json", { pubs: pubs.map((pub, index) => [
    `w${index + 1}`, pub.name, "pub", pub.lat, pub.lng, index === 2 ? "curated-pub" : index % 2 ? null : "",
  ]) });

  const result = readCoverageInputs(new Set());
  expect(result.boroughBaseline).toEqual({ Camden: { total: 100, priced: 1 } });
  expect(result.targets).toHaveLength(100);
  expect(result.targets.slice(0, 3).map((target) => target.venueId)).toEqual([
    "venue-uk-w1", "venue-uk-w2", "curated-pub",
  ]);
});
