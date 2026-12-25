import { describe, expect, it } from "vitest";
import { parseTaskVenues, dedupeVenues, allowedEvidenceUrl, validateDiscoveryPack, gateVenueEvidence, unseenNames } from "../scripts/lib/parallelVenueDiscovery.mjs";
import { parseArgs } from "../scripts/discover_parallel_venues.mjs";
import { buildCitySlim } from "../scripts/build_city_slim_index.mjs";
import { defined } from "@/__tests__/helpers/defined";

const city = { id: "birmingham", displayName: "Birmingham", bbox: [52.42, -1.98, 52.55, -1.8] as [number, number, number, number] };
const venue = {
  name: "Copper Rooms", kind: "bar", address: "12 Test Street, Birmingham, B1 1AA",
  website: "https://copperrooms.example/", lat: null, lng: null,
  evidence: [{ url: "https://copperrooms.example/", excerpt: "Copper Rooms cocktail bar, 12 Test Street, Birmingham, B1 1AA." }],
};
function result(value: Record<string, unknown> = venue) {
  return { output: { type: "json", content: { venues: [value] }, basis: [{
    field: "venues.0", confidence: "high", citations: [{
      url: "https://copperrooms.example/", excerpts: ["Copper Rooms cocktail bar, 12 Test Street, Birmingham, B1 1AA."],
    }],
  }] } };
}

describe("Parallel venue discovery", () => {
  it("refuses a source outside the static fence without asking the network", async () => {
    const url = "http://127.0.0.1/evidence";
    const row = { ...venue, kind: "bar" as const, postcode: "B1 1AA", locality: city.displayName, sourceUrls: [url], observedAt: "2026-10-04T10:00:00Z", lat: 52.48, lng: -1.90, coordinatePrecision: "postcode-centroid" as const,
      evidence: [{ url, excerpt: defined(venue.evidence[0]).excerpt }] };
    const gated = await gateVenueEvidence([row], city, async () => { throw new Error("Must not call the network"); });
    expect(gated.venues).toEqual([]);
    expect(defined(gated.rejected[0]).sources).toEqual([{ url, outcome: "refused", reason: "outside-source-fence" }]);
  });
  it("does not merge venue-type variants with different numbered addresses or no address evidence", () => {
    const row = { name: "Black Lion Hotel", address: "65 Chapel Street, Salford M3 5BZ", lat: 53.48461, lng: -2.249663, coordinatePrecision: "postcode-centroid" };
    const other = { name: "The Black Lion Pub", address: "200 Chapel Street, Salford M3 5BZ", lat: 53.48761, lng: -2.249663 };
    expect(dedupeVenues([row], [other]).accepted).toEqual([row]);
    expect(dedupeVenues([row], [{ ...other, lat: row.lat }]).accepted).toEqual([row]);
    expect(dedupeVenues([row], [{ ...other, address: "Salford", lat: row.lat }]).accepted).toEqual([row]);
  });
  it("withdraws evidence from a robots-refused or unreachable source", async () => {
    const row = { ...venue, kind: "bar" as const, postcode: "B1 1AA", locality: city.displayName, sourceUrls: [venue.website], observedAt: "2026-10-04T10:00:00Z", lat: 52.48, lng: -1.90, coordinatePrecision: "postcode-centroid" as const };
    for (const outcome of ["refused", "skipped"]) {
      const gated = await gateVenueEvidence([row], city, async () => ({ outcome, reason: "robots-unreadable" }));
      expect(gated.venues).toEqual([]);
      expect(gated.rejected).toMatchObject([{ name: "Copper Rooms", reason: "source-permission: insufficient permitted evidence" }]);
    }
  });
  it.each([
    "https://maps.google.com/place/123", "https://www.google.co.uk/maps/place/123",
    "https://maps.app.goo.gl/123", "https://googleusercontent.com/map",
    "https://localhost/pub", "https://169.254.169.254/pub", "https://tobycarvery.co.uk/pub",
  ])("rejects prohibited evidence URL %s", (url) => {
    expect(allowedEvidenceUrl(url)).toBe(false);
  });
  it("rejects invented quotations even when their URL is cited", () => {
    const parsed = parseTaskVenues(result({ ...venue, evidence: [{ url: venue.website, excerpt: "Copper Rooms pub, Birmingham B1 1AA. Invented sentence." }] }), city, "2026-10-04T10:00:00Z");
    expect(parsed.rejected).toEqual([{ name: "Copper Rooms", reason: "missing-venue-specific-citation" }]);
  });
  it("keeps source coordinates only when quoted, leaving invented points for geocoding", () => {
    const raw = result({ ...venue, lat: 52.48, lng: -1.90 });
    expect(defined(parseTaskVenues(raw, city, "2026-10-04T10:00:00Z").candidates[0]).lat).toBeNull();
  });
  it.each([
    ["Kemp Street, Middleton M24 4AA", [53.549124, -2.204766], "Middleton Archer", "Kemp Street, M24 4UA", [53.5482778, -2.203582], "Middleton Archer"],
    ["77 Kirkway, Middleton M24 1EP", [53.54189, -2.193338], "Lancashire Fold", "77, Kirkway, Manchester, M24 1FL", [53.5435209, -2.1928526], "Lancashire Fold"],
    ["119 Town Lane, Denton M34 2DF", [53.449893, -2.11816], "Jolly Hatters", "Town Lane, M34 2DH", [53.4494406, -2.1198538], "The Jolly Hatters"],
    ["60-62 High Street, City Centre, Manchester M4 1EA", [53.483842, -2.238327], "High Street Tavern", "5, Nicholas Croft, Manchester, M4 1EY", [53.4844707, -2.2384421], "High Street Tavern"],
    ["Springwood Avenue, Allerton, Liverpool L25 7UN", [53.361897, -2.871587], "Allerton Hall", "Clarke's Gardens, Liverpool, L25 7UN", [53.3633959, -2.8792324], "Allerton Hall"],
    ["98 Bewley Drive, Kirkby, Liverpool L32 6QL", [53.471722, -2.881459], "Kingfisher", "98, Bewley Drive, Liverpool, L32 6QJ", [53.4714449, -2.8828254], "Kingfisher"],
    ["78 London Road, Headington, Oxford OX3 9AA", [51.759856, -1.212887], "Royal Standard", "78, London Road, OX3 9AJ", [51.7592403, -1.213449], "The Royal Standard"],
    ["1 Lime Walk, Headington, Oxford OX3 7RD", [51.759531, -1.213994], "Britannia", "74, London Road, OX3 7AA", [51.7590452, -1.2139214], "The Britannia Inn"],
    ["21-23 Hollywood Road, Brislington, Bristol BS4 4LD", [51.437534, -2.549317], "Pilgrim Inn", "21, Hollywood Road, Bristol, BS4 4LE", [51.4352354, -2.5482971], "The Pilgrim Inn"],
  ])("matches the discovery at %s to the OSM pub already on the map", (address, [lat, lng], name, osmAddress, [osmLat, osmLng], osmName) => {
    const discovery = { name, address, lat: defined(lat), lng: defined(lng), coordinatePrecision: "postcode-centroid" };
    const osm = { name: osmName, address: osmAddress, lat: defined(osmLat), lng: defined(osmLng), osmId: "node/1" };
    expect(dedupeVenues([discovery], [osm])).toMatchObject({ accepted: [], duplicates: [{ name, matchedName: osmName, matchedId: "node/1" }] });
  });

  it("keeps same-name branches with different house numbers on one street apart within a centroid's spread", () => {
    const existing = [{ name: "Copper Rooms", address: "12, Test Street, B1 1AA", lat: 52.48, lng: -1.90, osmId: "node/1" }];
    const branch = { name: "Copper Rooms", address: "212 Test Street, Birmingham B1 4DD", lat: 52.483, lng: -1.90, coordinatePrecision: "postcode-centroid" };
    const unnumbered = { name: "Copper Rooms", address: "Test Street, Birmingham B1 4DD", lat: 52.483, lng: -1.90, coordinatePrecision: "postcode-centroid" };
    expect(dedupeVenues([branch], existing).accepted).toEqual([branch]);
    expect(dedupeVenues([unnumbered], existing).accepted).toEqual([]);
  });
  it.each(["--matches=Infinity", "--concurrency=0", "--processor=constructor", "--budget=10", "--cities=london", "--cities=sheffield"]) ("refuses invalid CLI input %s before spending", (arg) => {
    expect(() => parseArgs([arg])).toThrow();
  });
  it("does not retain a fabricated street address merely because postcode is cited", () => {
    const raw = result({ ...venue, address: "99 Invented Street, Birmingham, B1 1AA" });
    expect(parseTaskVenues(raw, city, "2026-10-04T10:00:00Z").candidates).toEqual([]);
  });
  it("refuses a persisted row whose street its quotes never state", () => {
    const row = { ...venue, address: "Upstairs, 99 Invented Street, Birmingham B1 1AA", postcode: "B1 1AA", locality: city.displayName, sourceUrls: [venue.website], observedAt: "2026-10-04T10:00:00Z", lat: 52.48, lng: -1.90, coordinatePrecision: "postcode-centroid",
      evidence: [{ url: venue.website, excerpt: "Copper Rooms cocktail bar, Upstairs, Birmingham, B1 1AA." }] };
    expect(() => validateDiscoveryPack({ city: city.id, venues: [row] }, city)).toThrow("Invalid Parallel venue evidence");
  });
  it("keeps paging only while a page names a venue not already known or returned", () => {
    const known = [{ name: "The Copper Rooms" }];
    expect(unseenNames([{ name: "Copper Rooms" }, { name: "Silver Rooms" }, { name: "silver rooms" }, null], known)).toEqual(["Silver Rooms"]);
    expect(unseenNames([{ name: "Copper Rooms" }], known)).toEqual([]);
    expect(unseenNames([], known)).toEqual([]);
  });
  it("publishes discovered bars and restaurants with their kind and no invented price", () => {
    const config = { ...city, shortPrefix: "bhm", enabled: true };
    const rows = [{ name: "Copper Rooms", lat: 52.48, lng: -1.90, kind: "bar" }, { name: "Silver Rooms", lat: 52.481, lng: -1.91, kind: "restaurant" }];
    const built = buildCitySlim(config, { pubs: rows });
    expect(built.slim.map((row) => [row.kind, row.cheapestPrice])).toEqual([["bar", null], ["restaurant", null]]);
    expect(defined(built.slim[1]).filterHints.amenities.food).toBe(true);
  });
  it("keeps a recorded pint on its city pin and leaves another city without a price", () => {
    const manchester = { id: "manchester", displayName: "Manchester", shortPrefix: "mcr", enabled: true, bbox: [53.3, -2.4, 53.6, -2.1] as [number, number, number, number] };
    const pub = { name: "The Ford Madox Brown", address: "1 Wilmslow Park, Wilmslow Road, Manchester, M13 9PD", lat: 53.4582074, lng: -2.2266611 };
    const row = { venueId: "venue-mcr-h1zk6u", name: pub.name, category: "beer", priceGbp: 3.5, lane: "listing-site", standing: "listed", sourceUrl: "https://guinndex.co.uk/pub/the-ford-madox-brown-jd-wetherspoon-manchester", publisher: "Guinndex", observedAt: "2026-04-12T16:16:29.590Z", basis: null, sampleSize: null, servingSize: "Pint", drinkLabel: "Guinness" };
    const withPrice = buildCitySlim(manchester, { pubs: [pub] }, [row]).slim[0];
    expect(withPrice).toMatchObject({ cheapestPrice: 3.5, priceSource: "Guinndex", priceObservedAt: "2026-04-12", cheapestPint: "Guinness", measure: "pint" });
    const emptyCity = { id: "oxford", displayName: "Oxford", shortPrefix: "oxf", enabled: true, bbox: [51.7, -1.4, 51.8, -1.1] as [number, number, number, number] };
    const withoutPrice = buildCitySlim(emptyCity, { pubs: [{ name: "Other Pub", lat: 51.75, lng: -1.25 }] }, [row]).slim[0];
    expect(withoutPrice?.cheapestPrice).toBeNull();
  });
  it("carries a sampled estimate without turning it into a recorded price", () => {
    const manchester = { id: "manchester", displayName: "Manchester", shortPrefix: "mcr", enabled: true, bbox: [53.3, -2.4, 53.6, -2.1] as [number, number, number, number] };
    const pub = { name: "The Ford Madox Brown", address: "1 Wilmslow Park, Wilmslow Road, Manchester, M13 9PD", lat: 53.4582074, lng: -2.2266611 };
    const row = { venueId: "venue-mcr-h1zk6u", name: pub.name, category: "beer", priceGbp: 6, lane: "estimate", standing: "estimate", sourceUrl: null, publisher: null, observedAt: "2026-11-13T00:00:00Z", basis: "nearby:2", sampleSize: 4 };
    const pin = buildCitySlim(manchester, { pubs: [pub] }, [row]).slim[0];
    expect(pin).toMatchObject({ cheapestPrice: null, estimate: { priceGbp: 6, basis: "nearby:2", sampleSize: 4 } });
  });
});
