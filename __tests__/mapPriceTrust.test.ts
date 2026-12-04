import { describe, expect, it } from "vitest";

import {
  mapPriceTrustBeats,
  unpricedVenueTrustLine,
} from "@/lib/mapPriceTrust";
import { COMMUNITY_PROVISIONAL_SHORT_NOTE } from "@/lib/communityPrice";

describe("mapPriceTrustBeats", () => {
  it("covers trusted, provisional, and unknown without inventing a fourth story", () => {
    const beats = mapPriceTrustBeats();
    expect(beats.map((beat) => beat.id)).toEqual([
      "trusted",
      "provisional",
      "unknown",
    ]);
    expect(beats.find((beat) => beat.id === "provisional")?.detail).toBe(
      COMMUNITY_PROVISIONAL_SHORT_NOTE,
    );
    expect(beats.find((beat) => beat.id === "unknown")?.detail).toMatch(/trusted pint price/i);
  });

  it("keeps the unpriced sheet line honest about grey pins", () => {
    for (const replacesEstimate of [true, false]) {
      expect(unpricedVenueTrustLine(replacesEstimate)).toMatch(/Grey on the map/);
      expect(unpricedVenueTrustLine(replacesEstimate)).not.toMatch(/!/);
    }
  });

  it("asks for a second drinker only where one report cannot set the pin", () => {
    expect(unpricedVenueTrustLine(true)).toMatch(/goes on the map/);
    expect(unpricedVenueTrustLine(true)).not.toMatch(/second/i);
    expect(unpricedVenueTrustLine(false)).toMatch(/second drinker/);
  });
});
