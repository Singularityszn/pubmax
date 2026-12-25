// The venue-level half of the truth contract (lib/venues.ts).
//
// `lib/venueTruth.ts` owns the reading rules; these hold the two functions that
// apply them to a whole venue record, including the two LAYERS a venue arrives
// in: one holding its source rows, and one built from the slim index which
// holds only presence flags.

import { describe, expect, it } from "vitest";

import { venueAmenityStatus } from "@/lib/venues";

describe("venueAmenityStatus", () => {
  it("reads a slim-built venue's flags as presence-or-unknown", () => {
    // No source rows: a flag that is on is a statement carried forward, and a
    // flag that is off is a flag nobody set, never a No.
    const slimShaped = {
      amenities: {
        food: true,
        cocktails: false,
        beerGarden: false,
        liveSports: false,
        liveMusic: false,
        pubQuiz: false,
        darts: false,
        pool: false,
        happyHour: false,
        karaoke: false,
        nonAlcoholic: false,
      },
    };
    const status = venueAmenityStatus(slimShaped);
    expect(status.food).toBe("known-true");
    expect(status.cocktails).toBe("unknown");
    expect(Object.values(status)).not.toContain("known-false");
  });
});
