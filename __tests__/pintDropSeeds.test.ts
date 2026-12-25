import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { manchesterDemoPintDrops } from "@/lib/cities/manchester/pintDropSeeds";
import {
  demoDropsFor,
  demoPintDropsForCity,
  londonDemoPintDrops,
} from "@/lib/pintDropSeeds";
import { listAllVisiblePintDrops, listVisiblePintDrops } from "@/lib/pintDrops";
import { groupVenuePrices, type VenuePrice } from "@/lib/venues";
import { PINT_DATASET as dataset } from "./helpers/bundledData";
import { defined } from "@/__tests__/helpers/defined";

const venues = groupVenuePrices(dataset as VenuePrice[]);
const venueById = new Map(venues.map((venue) => [venue.id, venue]));

// Demo content is opt-in (lib/demoContent.ts), and these tests read the seeds.
beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_DEMO_CONTENT", "on");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("demo Pint Drop seeds", () => {

  it("every London seed venueId resolves to a real curated heritage venue in the dataset", () => {
    for (const drop of londonDemoPintDrops) {
      const venue = venueById.get(drop.venueId);
      expect(venue, `seed ${drop.id} points at missing venue ${drop.venueId}`).toBeDefined();
      // These are the curated heritage pubs — each carries an editorial note.
      expect(venue!.curation.heritageNote, `${venue!.name} is not curated`).toBeTruthy();
    }
  });

  it("seeds ride the single in-memory read path (no second render path)", () => {
    // Unscoped defaults to London — Manchester seeds stay off the London feed.
    const all = listAllVisiblePintDrops();
    for (const drop of londonDemoPintDrops) {
      expect(all.some((d) => d.id === drop.id)).toBe(true);
    }
    for (const drop of manchesterDemoPintDrops) {
      expect(all.some((d) => d.id === drop.id)).toBe(false);
    }
    const first = defined(londonDemoPintDrops[0]);
    expect(listVisiblePintDrops(first.venueId)).toContainEqual(first);
    expect(demoDropsFor(first.venueId)).toContainEqual(first);
    expect(demoDropsFor("venue-nope")).toEqual([]);
  });

  it("city-scoped unscoped reads keep Manchester seeds off London and vice versa", () => {
    expect(demoPintDropsForCity("london")).toEqual(londonDemoPintDrops);
    expect(demoPintDropsForCity(undefined)).toEqual(londonDemoPintDrops);
    expect(demoPintDropsForCity("manchester")).toEqual(manchesterDemoPintDrops);

    const londonFeed = listAllVisiblePintDrops("london");
    const mcrFeed = listAllVisiblePintDrops("manchester");
    expect(londonFeed.every((d) => !d.venueId.startsWith("venue-mcr-"))).toBe(true);
    expect(mcrFeed.every((d) => d.venueId.startsWith("venue-mcr-"))).toBe(true);
    expect(mcrFeed.length).toBe(manchesterDemoPintDrops.length);
  });
});
