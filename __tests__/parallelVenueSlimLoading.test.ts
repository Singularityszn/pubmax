import { existsSync, readdirSync, readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/offlineCache", () => ({
  offlineCache: { get: async () => null, set: async () => true },
}));

import { bundlePricesForCategory, bundleRowsByVenue, parseUkPriceBundleRows } from "@/lib/ukPriceBundle";
import { confirmedPubClosure } from "@/lib/verifiedClosedPubs";
import { loadSlimVenuesFromPathResult } from "@/lib/venuesSlim";
import { isBirminghamMembersClub } from "@/scripts/build_city_slim_index.mjs";

afterEach(() => vi.unstubAllGlobals());

const discoveredCities = readdirSync("data/cities").filter((city) => existsSync(`data/cities/${city}/parallel_venues.json`));

// Discovery supplies identity only. The separate UK price bundle can later supply a pint.
const prices = bundleRowsByVenue(parseUkPriceBundleRows(JSON.parse(readFileSync("public/data/uk_prices/rows.json", "utf8"))));

// The reviewed duplicate: the Plough discovery whose old id names the priced OSM pub.
const PLOUGH = { discovery: "venue-bhm-lt0ydp", owner: "venue-bhm-m922xj" };
const cityAliases: Record<string, string> = JSON.parse(readFileSync("public/data/cities/venue_id_aliases.json", "utf8")).aliases;

describe("Parallel venues in runtime city packs", () => {
  it("ships a discovery pack for exactly the cities the run reports accepted venues in", () => {
    const summary = JSON.parse(readFileSync("data/parallel-discovery/summary.json", "utf8"));
    const reported = summary.cities.filter((city: { totalAccepted: number }) => city.totalAccepted > 0).map((city: { city: string }) => city.city);
    expect([...discoveredCities].sort()).toEqual([...reported].sort());
  });

  it("claims all-city coverage only when every slice of every city map is complete", () => {
    const summary = JSON.parse(readFileSync("data/parallel-discovery/summary.json", "utf8"));
    const maps = readdirSync("data/cities").filter((city) => existsSync(`data/cities/${city}/osm_pubs.json`)).sort();
    expect(summary.cities.map((city: { city: string }) => city.city).sort()).toEqual(maps);
    for (const city of summary.cities) expect(city.complete).toBe(city.slicesComplete === city.slices);
    expect(summary.allCitiesComplete).toBe(summary.cities.every((city: { complete: boolean }) => city.complete));
  });

  it.each(discoveredCities)("loads the entire %s pack with its discoveries", async (city) => {
    const pack = JSON.parse(readFileSync(`public/data/cities/${city}/venues_slim.core.json`, "utf8"));
    const discoveries = JSON.parse(readFileSync(`data/cities/${city}/parallel_venues.json`, "utf8"));
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(pack))));
    const loaded = await loadSlimVenuesFromPathResult(`/parallel-test/${city}`, { expectedRevision: pack.revision });
    expect(loaded.status).toBe("ready");
    const open = pack.rows.filter((row: { id: string }) => !confirmedPubClosure(row.id));
    expect(loaded.rows).toHaveLength(open.length);
    for (const venue of discoveries.venues) {
      const match = loaded.rows.find((row) => row.id === venue.id);
      if (city === "birmingham" && isBirminghamMembersClub(venue)) {
        expect(match).toBeUndefined();
      } else if (city === "birmingham" && venue.id === PLOUGH.discovery) {
        expect(match).toBeUndefined();
        expect(cityAliases[venue.id]).toBe(PLOUGH.owner);
        const owner = loaded.rows.find((row) => row.id === PLOUGH.owner);
        const pint = bundlePricesForCategory(prices.get(PLOUGH.owner) ?? [], "beer").listed;
        expect(pint).toBeTruthy();
        expect(owner).toMatchObject({
          name: "The Plough Harborne", cheapestPrice: pint?.priceGbp, cheapestPint: pint?.drinkLabel, measure: "pint",
          priceSource: pint?.publisher, priceObservedAt: pint?.observedAt.slice(0, 10),
        });
      } else {
        expect(venue).not.toHaveProperty("cheapestPrice");
        expect(match).toMatchObject({ name: venue.name, kind: venue.kind });
        const pint = venue.kind === "pub" ? bundlePricesForCategory(prices.get(venue.id) ?? [], "beer").listed : null;
        if (!pint) {
          expect(match?.cheapestPrice).toBeNull();
        } else {
          expect(match).toMatchObject({
            cheapestPrice: pint.priceGbp, cheapestPint: pint.drinkLabel, measure: "pint",
            priceSource: pint.publisher, priceObservedAt: pint.observedAt.slice(0, 10),
          });
        }
      }
    }
  });

  it("keeps the reviewed Plough discovery in its artifact and routes its id to the OSM pub", () => {
    const discoveries = JSON.parse(readFileSync("data/cities/birmingham/parallel_venues.json", "utf8"));
    expect(discoveries.venues.map((venue: { id: string }) => venue.id)).toContain(PLOUGH.discovery);
    const pack = JSON.parse(readFileSync("public/data/cities/birmingham/venues_slim.core.json", "utf8"));
    const ids = pack.rows.map((row: { id: string }) => row.id);
    expect(ids).not.toContain(PLOUGH.discovery);
    expect(ids).toContain(PLOUGH.owner);
    expect(cityAliases[PLOUGH.discovery]).toBe(PLOUGH.owner);
  });

  it.each([
    { cheapestPrice: 12 },
    { cheapestPrice: null, anchorLabel: "House cocktail" },
    { cheapestPrice: null, anchorCourse: "main" },
  ])("still rejects priced or incomplete anchor claims: %j", async (claim) => {
    const row = { id: "venue-test-anchor", name: "Test Bar", kind: "bar", borough: "Leeds", lat: 53.8, lng: -1.55, ...claim };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ revision: "test", rows: [row] }))));
    const loaded = await loadSlimVenuesFromPathResult(`/parallel-test/${JSON.stringify(claim)}`, { expectedRevision: "test" });
    expect(loaded).toEqual({ rows: [], status: "unavailable" });
  });
});
