import { hash } from "node:crypto";
import { promises as fs } from "fs";

import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";

import {
  getVenueIndex,
  lookupCanonicalVenue,
  readCityVenueIndex,
  resetVenueIndexForTests,
  venueOsmIds,
} from "@/lib/venueIndex";
import {
  lookupCanonicalVenueWithOsm,
  resetVenueOsmIndexForTests,
} from "@/lib/venueIndexOsm";
import { osmFactsForOsmIds } from "@/lib/osmPubFacts.server";
import { LONDON_VENUE_OSM_FILE } from "@/lib/londonVenueOsmFile.mjs";
import { UK_OSM_PUBS_FILE } from "@/lib/ukOsmPubsFile.mjs";
import { currentFamousVenueIds } from "@/__tests__/helpers/currentFamousVenues";

beforeEach(() => {
  resetVenueIndexForTests();
  resetVenueOsmIndexForTests();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  resetVenueIndexForTests();
  resetVenueOsmIndexForTests();
});

describe("getVenueIndex", () => {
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

  it("keeps both OSM references in source order without changing the plain venue index", async () => {
    const read = vi.spyOn(fs, "readFile");
    const id = "venue-1ha28jc";
    const lookup = await lookupCanonicalVenueWithOsm(id);
    expect(lookup).toMatchObject({
      status: "found",
      venue: { osmId: "node/13235500301", osmIds: ["node/13235500301", "way/556177108"] },
    });
    expect(read.mock.calls.some(([file]) => String(file).endsWith(UK_OSM_PUBS_FILE))).toBe(false);
    const plain = await lookupCanonicalVenue(id);
    if (plain.status !== "found") throw new Error("plain venue missing");
    expect(plain.venue.osmIds).toBeUndefined();
    expect(plain.venue.osmId).toBeUndefined();
  });

  it("rejects a wrong owner and retries after the UK source matches the build again", async () => {
    const id = "venue-10paqy";
    const read = fs.readFile.bind(fs);
    const source = (osmId: string) => Buffer.from(JSON.stringify({ pubs: [
      { osmId, curatedRef: { source: "curated-london-slim", id: "venue-1i5w333" } },
    ] }));
    const expected = hash("sha256", source("n2"));
    vi.stubEnv("PUBMAX_UK_OSM_DIGEST", expected);
    let available = source("n3");
    vi.spyOn(fs, "readFile").mockImplementation(async (file, ...args) => {
      if (String(file).endsWith(LONDON_VENUE_OSM_FILE)) {
        const pack = JSON.parse(await read(file, "utf8"));
        pack.source = expected;
        pack.rows[0] = ["node/1", id];
        return JSON.stringify(pack);
      }
      if (String(file).endsWith(UK_OSM_PUBS_FILE)) return available;
      return read(file, ...(args as [BufferEncoding]));
    });
    expect((await lookupCanonicalVenueWithOsm(id)).status).toBe("unavailable");
    available = source("n2");
    expect(await lookupCanonicalVenueWithOsm(id)).toMatchObject({
      status: "found", venue: { osmId: "node/2", osmIds: ["node/2"] },
    });
  });
});

describe("lookupCanonicalVenue", () => {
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
});
