import { readFileSync } from "node:fs";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  clearVenueDetailEntriesForTests,
  getManifestReadAttemptsForTests,
  getVenueDetail,
  isVenueDetailId,
  resetVenueDetailCachesForTests,
  setVenueDetailCacheMaxForTests,
  setVenueDetailIndexFileForTests,
  venueDetailCachedIdsForTests,
  venueFromDetailArtifact,
} from "@/lib/venueDetailIndex";
import {
  resetVenueAliasesForTests,
} from "@/lib/venueAliases";
import { lookupCanonicalVenue } from "@/lib/venueIndex";
import {
  stableVenueIdFromKey,
  venueGroupingKey,
  type VenuePrice,
} from "@/lib/venues";

const ROOT = path.resolve(__dirname, "..");
const RAW_PATH = path.join(ROOT, "public", "data", "pint_prices_app_dataset.json");
const SEED_VENUE_ID = "venue-16pnwmm";
const FAMOUS_BAR_ID = "bar-american-bar-savoy";
const FIXTURE_RESTAURANT_ID = "restaurant-fixture-seed-fallback";
const FIXTURE_CANONICAL_ID = "restaurant-fixture-canonical";

const rows = JSON.parse(readFileSync(RAW_PATH, "utf8")) as VenuePrice[];
const seedRows = rows.filter(
  (row) => stableVenueIdFromKey(venueGroupingKey(row)) === SEED_VENUE_ID,
);

vi.mock("@/lib/venueIndex", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/venueIndex")>();
  return {
    ...actual,
    lookupCanonicalVenue: async (id: string) => {
      if (id !== FIXTURE_RESTAURANT_ID && id !== FIXTURE_CANONICAL_ID) return actual.lookupCanonicalVenue(id);
      const slimVenue = {
        id,
        name: "Fixture Chop House",
        lat: 51.5108,
        lng: -0.1232,
        borough: "Westminster",
        kind: "restaurant" as const,
      };
      return { status: "found" as const, canonicalId: id, venue: slimVenue, slimVenue };
    },
  };
});

beforeEach(() => {
  // Fallback and menu enrichment are development behavior, even during a production build.
  vi.stubEnv("NODE_ENV", "test");
  resetVenueDetailCachesForTests();
});

afterEach(() => {
  resetVenueDetailCachesForTests();
  resetVenueAliasesForTests();
  vi.unstubAllEnvs();
});

describe("venueDetailIndex", () => {
  it("rejects ids that cannot be generated venue ids", async () => {
    expect(isVenueDetailId("venue-16pnwmm")).toBe(true);
    expect(isVenueDetailId("venue-mcr-1lwo5lo")).toBe(true);
    expect(isVenueDetailId("venue-oxf-16404bl")).toBe(true);
    expect(isVenueDetailId("venue-glw-dsoj3p")).toBe(true);
    // Forward-compat: today's ids are ≤12 chars, but the regex allows up to 24
    // so a future id-generator bump doesn't need a code change here. 25 is out.
    expect(isVenueDetailId(`venue-${"a".repeat(24)}`)).toBe(true);
    expect(isVenueDetailId(`venue-${"a".repeat(25)}`)).toBe(false);
    expect(isVenueDetailId(FAMOUS_BAR_ID)).toBe(true);
    expect(isVenueDetailId("venue-mcr-")).toBe(false);
    expect(isVenueDetailId("../venue-16pnwmm")).toBe(false);
    expect(isVenueDetailId("venue-16pnwmm.json")).toBe(false);
    await expect(getVenueDetail("../venue-16pnwmm")).resolves.toBeNull();
  });

  it("rejects artifacts whose id or grouped rows do not match the expected id", () => {
    expect(venueFromDetailArtifact({ id: "venue-other", rows: seedRows }, SEED_VENUE_ID)).toBeNull();
    expect(venueFromDetailArtifact({ id: SEED_VENUE_ID, rows: [] }, SEED_VENUE_ID)).toBeNull();
  });

  it("range-loads a full venue detail from the generated artifact", async () => {
    const venue = await getVenueDetail(SEED_VENUE_ID);
    expect(venue?.id).toBe(SEED_VENUE_ID);
    expect(venue?.prices.length).toBe(seedRows.length);
    expect(venue?.name).toBe(seedRows[0]?.pub_name);
  });

  it("keeps the map zone on the first detail read for an unpriced London pub", async () => {
    const id = "venue-1rqsqdd"; // The Park Tavern, Eltham.
    const pin = await lookupCanonicalVenue(id);
    if (pin.status !== "found") throw new Error("Missing London pub fixture");
    expect(pin.slimVenue.zone).toBeDefined();
    expect((await getVenueDetail(id))?.zone).toBe(pin.slimVenue.zone);
  });

  it("retries a failed manifest read instead of caching null forever", async () => {
    setVenueDetailIndexFileForTests(
      path.join(ROOT, "data", "generated", "missing-venue-detail-index.json"),
    );
    await getVenueDetail(SEED_VENUE_ID);
    expect(getManifestReadAttemptsForTests()).toBe(1);

    // I/O failures leave the manifest cache unset, so the next call re-reads.
    clearVenueDetailEntriesForTests();
    await getVenueDetail(SEED_VENUE_ID);
    expect(getManifestReadAttemptsForTests()).toBe(2);
  });

  it("preserves the full city slim row when no detail artifact exists", async () => {
    const venue = await getVenueDetail("venue-bat-1vw6eb2");

    expect(venue).toMatchObject({
      id: "venue-bat-1vw6eb2",
      name: "The Raven",
      address: "6-7, queen street, bath, ba1 1he",
      hasStory: true,
      filterHints: {
        amenities: { food: true, beerGarden: true },
        curation: { hasStory: true },
      },
      prices: [],
    });
  });

  it("evicts the least recently read venue once the detail cache reaches its bound", async () => {
    const MANCHESTER_ID = "venue-mcr-1lwo5lo";
    setVenueDetailCacheMaxForTests(2);

    await expect(getVenueDetail(SEED_VENUE_ID)).resolves.toMatchObject({ id: SEED_VENUE_ID });
    await expect(getVenueDetail(MANCHESTER_ID)).resolves.toMatchObject({ id: MANCHESTER_ID });
    expect(venueDetailCachedIdsForTests()).toEqual([SEED_VENUE_ID, MANCHESTER_ID]);

    // Reading the older venue again makes it the most recent one.
    await getVenueDetail(SEED_VENUE_ID);
    expect(venueDetailCachedIdsForTests()).toEqual([MANCHESTER_ID, SEED_VENUE_ID]);

    // A third venue evicts Manchester, the least recently read.
    await expect(getVenueDetail(FAMOUS_BAR_ID)).resolves.toMatchObject({ id: FAMOUS_BAR_ID });
    expect(venueDetailCachedIdsForTests()).toEqual([SEED_VENUE_ID, FAMOUS_BAR_ID]);

    // The evicted venue still resolves; it is read again rather than lost.
    await expect(getVenueDetail(MANCHESTER_ID)).resolves.toMatchObject({ id: MANCHESTER_ID });
    expect(venueDetailCachedIdsForTests()).toHaveLength(2);
  });
});
