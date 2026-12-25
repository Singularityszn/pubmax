import { describe, expect, it } from "vitest";

import {
  accessibilityChipLabels,
  matchesAccessibilityFilters,
  type VenueAccessibility,
} from "@/lib/venueAccessibility";
import { type Venue } from "@/lib/venues";
import {
  getVenueAccessibility,
} from "@/lib/venueAccessibilitySeeds";

const NO_FILTERS = { stepFree: false, accessibleToilet: false, seatedService: false };

// Minimal Venue factory: only the `accessibility` block matters to these units.
function venueWith(accessibility?: VenueAccessibility): Venue {
  return { accessibility } as unknown as Venue;
}

describe("matchesAccessibilityFilters — unknown FAILS a positive filter", () => {

  it("step-free filter shows only pubs KNOWN step-free", () => {
    const filters = { ...NO_FILTERS, stepFree: true };
    expect(matchesAccessibilityFilters(venueWith({ stepFree: true }), filters)).toBe(true);
    // Unknown fails.
    expect(matchesAccessibilityFilters(venueWith(undefined), filters)).toBe(false);
    // Documented-false fails (never optimistically included).
    expect(matchesAccessibilityFilters(venueWith({ stepFree: false }), filters)).toBe(false);
  });
});

describe("display helpers", () => {

  it("never emits a chip for an unknown or documented-false facet", () => {
    expect(accessibilityChipLabels(venueWith({ stepFree: false }))).toEqual([]);
    expect(accessibilityChipLabels(venueWith(undefined))).toEqual([]);
  });
});

describe("curated seed — honest, sourced, lands on the real dataset", () => {

  it("borough guard keeps a pinned seed off the wrong-borough pub", () => {
    // The Coronet seed is pinned to Islington.
    expect(getVenueAccessibility("The Coronet", "Islington")?.stepFree).toBe(true);
    expect(getVenueAccessibility("The Coronet", "Westminster")).toBeUndefined();
  });
});
