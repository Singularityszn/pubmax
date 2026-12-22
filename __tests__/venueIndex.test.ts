import { promises as fs } from "fs";

import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";

import {
  buildVenueIndex,
  getVenueIndex,
  lookupCanonicalVenue,
  readCityVenueIndex,
  resetVenueIndexForTests,
  venueMapUrl,
  venueOsmIds,
  type VenueRef,
} from "@/lib/venueIndex";
import {
  lookupCanonicalVenueWithOsm,
  resetVenueOsmIndexForTests,
} from "@/lib/venueIndexOsm";
import { cityVenueIdForPub } from "@/lib/cityVenueId.mjs";
import { osmFactsForOsmIds } from "@/lib/osmPubFacts.server";
import type { Venue } from "@/lib/venues";
import { currentFamousVenueIds } from "@/__tests__/helpers/currentFamousVenues";

// buildVenueIndex only reads id/name/primaryBorough/latitude/longitude, so a
// partial cast keeps fixtures readable.
function v(over: Partial<Venue> & { id: string; name: string }): Venue {
  return {
    address: "",
    latitude: 51.5,
    longitude: -0.1,
    primaryBorough: "",
    visibleBoroughs: [],
    cheapestPrice: null,
    cheapestPint: "",
    ...over,
  } as Venue;
}

beforeEach(() => {
  resetVenueIndexForTests();
  resetVenueOsmIndexForTests();
});

afterEach(() => {
  vi.restoreAllMocks();
  resetVenueIndexForTests();
  resetVenueOsmIndexForTests();
});

describe("buildVenueIndex", () => {
  it("maps ids to name/borough/coords and falls back to London with no borough", () => {
    const index = buildVenueIndex([
      v({ id: "venue-a", name: "The Nellie Dean", primaryBorough: "Westminster", latitude: 51.51, longitude: -0.13 }),
      v({ id: "venue-b", name: "The Grapes", kind: "bar" }), // no borough
    ]);
    const a = index.get("venue-a") as VenueRef;
    expect(a.name).toBe("The Nellie Dean");
    expect(a.borough).toBe("Westminster");
    expect(a.lat).toBe(51.51);
    expect(a.lng).toBe(-0.13);
    expect(index.get("venue-b")?.borough).toBe("London");
    expect(index.get("venue-b")?.kind).toBe("bar");
    expect(index.has("venue-unknown")).toBe(false);
  });
});

describe("getVenueIndex", () => {
  it("does not cache a malformed top-level slim index as empty", async () => {
    const readFile = vi.spyOn(fs, "readFile");
    let malformed = true;
    readFile.mockImplementation(async () =>
      malformed
        ? JSON.stringify({ venues: [] })
        : JSON.stringify([
            {
              id: "venue-retry",
              name: "The Retry Arms",
              borough: "Camden",
              lat: 51.52,
              lng: -0.14,
            },
          ]),
    );

    const city = { id: "test", slimVenuesPath: "/data/test/venues_slim.json" };
    expect(await readCityVenueIndex(city)).toBeNull();

    malformed = false;
    expect(await readCityVenueIndex(city)).toEqual(expect.any(Map));
    expect((await readCityVenueIndex(city))?.get("venue-retry")).toMatchObject({
      venue: { name: "The Retry Arms", borough: "Camden" },
    });
  });

  it("does not cache an empty index when every city pack fails", async () => {
    const readFile = vi.spyOn(fs, "readFile");
    let failAll = true;
    readFile.mockImplementation(async (file) => {
      if (failAll) throw new Error("missing index");
      if (String(file).endsWith("osm_pubs.json")) return JSON.stringify({ pubs: [] });
      return JSON.stringify([
        {
          id: "venue-retry",
          name: "The Retry Arms",
          borough: "Camden",
          lat: 51.52,
          lng: -0.14,
        },
      ]);
    });

    expect(await getVenueIndex()).toEqual(new Map());
    failAll = false;
    const retried = await getVenueIndex();

    expect(retried.get("venue-retry")).toMatchObject({
      name: "The Retry Arms",
      borough: "Camden",
    });
    expect(readFile.mock.calls.length).toBeGreaterThanOrEqual(10);
  });

  it("keeps other cities when one slim pack is missing and retries only that city", async () => {
    const realRead = fs.readFile.bind(fs);
    let failManchester = true;
    const readFile = vi.spyOn(fs, "readFile").mockImplementation(async (file, ...args) => {
      if (failManchester && String(file).endsWith("cities/manchester/venues_slim.json")) {
        throw new Error("missing manchester pack");
      }
      return realRead(file, ...(args as [BufferEncoding]));
    });

    const index = await getVenueIndex();

    expect(index.size).toBeGreaterThan(0);
    expect(index.has("venue-mcr-1lwo5lo")).toBe(false);
    expect(index.get("venue-oxf-16404bl")).toMatchObject({
      name: "Turf Tavern",
      borough: "Oxford",
    });

    // Loaded cities stay cached — only the failed pack is re-read.
    const callsAfterFirst = readFile.mock.calls.length;
    await getVenueIndex();
    expect(readFile.mock.calls.length).toBe(callsAfterFirst + 1);

    // Once the pack recovers, its venues appear without a restart.
    failManchester = false;
    const recovered = await getVenueIndex();
    expect(recovered.get("venue-mcr-1lwo5lo")).toMatchObject({
      name: "Peveril of the Peak",
      borough: "Manchester",
    });

    // Fully loaded now — memoized, no further reads.
    const callsAfterRecovery = readFile.mock.calls.length;
    await getVenueIndex();
    expect(readFile.mock.calls.length).toBe(callsAfterRecovery);
  });

  it("includes enabled city slim packs, not just London", async () => {
    const index = await getVenueIndex();

    expect(index.get("venue-oxf-16404bl")).toMatchObject({
      name: "Turf Tavern",
      borough: "Oxford",
    });
    const americanBar = index.get("bar-american-bar-savoy");
    if (currentFamousVenueIds().has("bar-american-bar-savoy")) {
      expect(americanBar).toMatchObject({
        name: "American Bar at The Savoy",
        borough: "Westminster",
      });
    } else {
      expect(americanBar).toBeUndefined();
    }
  });

  it("resolves outer London OSM ownership to its curated venue", async () => {
    expect(await lookupCanonicalVenueWithOsm("venue-1fgvf4p")).toMatchObject({
      status: "found",
      canonicalId: "venue-1fgvf4p",
      venue: { osmId: "way/270582394" },
    });
  });

  it("retains Miller's Well's OSM facts after its venue IDs merge", async () => {
    const result = await lookupCanonicalVenueWithOsm("venue-10paqy");
    expect(result).toMatchObject({
      status: "found",
      venue: { osmIds: expect.arrayContaining(["node/333279289"]) },
    });
    if (result.status !== "found") throw new Error("merged venue missing");
    expect(await osmFactsForOsmIds(venueOsmIds(result.venue))).toMatchObject({
      osmId: "node/333279289",
      wheelchair: "yes",
      outdoorSeating: "yes",
      realAle: "yes",
    });
  });

  it("retains every OSM identity owned by one curated venue", async () => {
    expect(await lookupCanonicalVenueWithOsm("venue-1ha28jc")).toMatchObject({
      status: "found",
      venue: {
        osmId: "node/13235500301",
        osmIds: ["node/13235500301", "way/556177108"],
      },
    });
  });

  it.each([
    ["venue-cnzol4", "node/26603929"],
    ["venue-1xb7r7i", "way/631474504"],
    ["venue-1b9434y", "way/299039550"],
    ["venue-s68ndf", "way/108251970"],
  ])("retains the sourced OSM identity for merged venue %s", async (id, osmId) => {
    const result = await lookupCanonicalVenueWithOsm(id);
    expect(result).toMatchObject({
      status: "found",
      canonicalId: id,
      venue: { osmIds: expect.arrayContaining([osmId]) },
    });
    if (result.status !== "found") throw new Error("merged venue missing");
    expect(await osmFactsForOsmIds(venueOsmIds(result.venue))).toMatchObject({
      osmId,
      liveSport: "yes",
      readOn: "2026-12-15",
    });
  });

  it("shares one OSM identity pack load across concurrent venue lookups", async () => {
    const realRead = fs.readFile.bind(fs);
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    let started!: () => void;
    const reading = new Promise<void>((resolve) => { started = resolve; });
    let osmReads = 0;
    vi.spyOn(fs, "readFile").mockImplementation(async (file, ...args) => {
      if (String(file).endsWith("uk_osm_pubs.json")) {
        osmReads += 1;
        started();
        await held;
      }
      return realRead(file, ...(args as [BufferEncoding]));
    });

    await lookupCanonicalVenue("venue-1fgvf4p");
    const pending = Promise.all(Array.from({ length: 8 }, () =>
      lookupCanonicalVenueWithOsm("venue-1fgvf4p"),
    ));
    await reading;
    release();
    const venues = await pending;
    expect(venues.every((venue) => venue.status === "found" && venue.venue.osmId === "way/270582394")).toBe(true);
    expect(osmReads).toBe(1);
  });

  it("retries a city when its OSM identity pack has a transient failure", async () => {
    const realRead = fs.readFile.bind(fs);
    let failOxfordOsm = true;
    vi.spyOn(fs, "readFile").mockImplementation(async (file, ...args) => {
      if (failOxfordOsm && String(file).endsWith("cities/oxford/osm_pubs.json")) {
        throw new Error("missing Oxford OSM pack");
      }
      return realRead(file, ...(args as [BufferEncoding]));
    });

    expect(await lookupCanonicalVenueWithOsm("venue-oxf-16404bl")).toEqual({
      status: "unavailable",
      canonicalId: "venue-oxf-16404bl",
    });

    failOxfordOsm = false;
    expect(await lookupCanonicalVenueWithOsm("venue-oxf-16404bl")).toMatchObject({
      status: "found",
      venue: { osmId: "way/97822057" },
    });
  });

  it("skips malformed OSM rows without aborting city enrichment", async () => {
    const pub = {
      name: "Fixture Arms",
      address: "1 Test Street",
      lat: 53.48,
      lng: -2.24,
    };
    const venueId = cityVenueIdForPub("manchester", pub);
    const realRead = fs.readFile.bind(fs);
    vi.spyOn(fs, "readFile").mockImplementation(async (file, ...args) => {
      const filename = String(file);
      if (filename.endsWith("cities/manchester/venues_slim.json")) {
        return JSON.stringify([
          {
            id: venueId,
            name: pub.name,
            borough: "Manchester",
            lat: pub.lat,
            lng: pub.lng,
          },
        ]);
      }
      if (filename.endsWith("cities/manchester/osm_pubs.json")) {
        return JSON.stringify({
          pubs: [
            { ...pub, osmId: { malformed: true } },
            { ...pub, osmId: "way/123456" },
          ],
        });
      }
      return realRead(file, ...(args as [BufferEncoding]));
    });

    if (!venueId) throw new Error("fixture venue id must be available");
    expect(await lookupCanonicalVenueWithOsm(venueId)).toMatchObject({
      status: "found",
      venue: { osmId: "way/123456", osmIds: ["way/123456"] },
    });
  });
});

describe("lookupCanonicalVenue", () => {
  it("preserves locality on slim venue lookups", async () => {
    await expect(lookupCanonicalVenue("venue-1vle947")).resolves.toMatchObject({
      status: "found",
      slimVenue: {
        name: "The Sir Christopher Hatton",
        borough: "Camden",
        locality: "Hatton Garden",
      },
    });
  });

  it("keeps the listed pint tuple, so a saved pint plan can price its stops", async () => {
    vi.spyOn(fs, "readFile").mockResolvedValue(JSON.stringify([
      {
        id: "venue-pint",
        name: "The Listed Arms",
        borough: "Camden",
        lat: 51.52,
        lng: -0.14,
        cheapestPrice: 5.2,
        fairPint: [520, "https://example.com/menu", "2026-11-01"],
      },
    ]));

    const lookup = await readCityVenueIndex({ id: "test", slimVenuesPath: "/data/test/venues_slim.json" });
    expect(lookup?.get("venue-pint")?.slimVenue.fairPint).toEqual([520, "https://example.com/menu", "2026-11-01"]);
  });

  it("says which unpriced pubs have no recorded pint, so an account's report can take the estimate's place", async () => {
    const row = (id: string) => ({ id, name: id, borough: "Birmingham", lat: 52.48, lng: -1.9, cheapestPrice: null });
    vi.spyOn(fs, "readFile").mockResolvedValue(JSON.stringify({
      rows: [row("venue-bir-none"), row("venue-bir-held")], bundlePricesChecked: true, recordedPintVenueIds: ["venue-bir-held"],
    }));
    const index = await readCityVenueIndex({ id: "test-bir", slimVenuesPath: "/data/test-bir/venues_slim.json" });
    expect(index?.get("venue-bir-none")?.slimVenue.hasRecordedPrice).toBe(false);
    expect(index?.get("venue-bir-held")?.slimVenue.hasRecordedPrice).toBe(true);
  });

  it("keeps base lookup available when OSM enrichment is unavailable", async () => {
    const realRead = fs.readFile.bind(fs);
    let failManchesterOsm = true;
    vi.spyOn(fs, "readFile").mockImplementation(async (file, ...args) => {
      if (failManchesterOsm && String(file).endsWith("cities/manchester/osm_pubs.json")) {
        throw new Error("missing manchester OSM pack");
      }
      return realRead(file, ...(args as [BufferEncoding]));
    });

    expect(await lookupCanonicalVenue("venue-mcr-1lwo5lo")).toMatchObject({
      status: "found",
      canonicalId: "venue-mcr-1lwo5lo",
      venue: { name: "Peveril of the Peak", borough: "Manchester" },
    });
    expect(await lookupCanonicalVenueWithOsm("venue-mcr-1lwo5lo")).toEqual({
      status: "unavailable",
      canonicalId: "venue-mcr-1lwo5lo",
    });

    failManchesterOsm = false;
    expect(await lookupCanonicalVenueWithOsm("venue-mcr-1lwo5lo")).toMatchObject({
      status: "found",
      canonicalId: "venue-mcr-1lwo5lo",
      venue: { name: "Peveril of the Peak", borough: "Manchester" },
    });
    expect(await lookupCanonicalVenue("venue-mcr-doesnotexist")).toEqual({
      status: "unknown",
      canonicalId: "venue-mcr-doesnotexist",
    });
  });
});

describe("venueMapUrl", () => {
  it("builds a ?sel= link that the map reads to select the venue", () => {
    expect(venueMapUrl("venue-a")).toBe("/map?sel=venue-a");
    expect(venueMapUrl("venue-mcr-1lwo5lo")).toBe("/map/manchester?sel=venue-mcr-1lwo5lo");
    expect(venueMapUrl("venue-oxf-16404bl")).toBe("/map/oxford?sel=venue-oxf-16404bl");
    // encodes ids defensively
    expect(venueMapUrl("a b")).toBe("/map?sel=a%20b");
  });
});
