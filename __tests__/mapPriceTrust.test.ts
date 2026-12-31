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
    expect(beats.find((beat) => beat.id === "unknown")?.detail).toMatch(/pint price/i);
  });

  it("says an unpriced pub has no price", () => {
    for (const replacesEstimate of [true, false]) {
      expect(unpricedVenueTrustLine(replacesEstimate)).toMatch(/No pint price yet/);
      expect(unpricedVenueTrustLine(replacesEstimate)).not.toMatch(/!/);
    }
  });

  it("promises a pin only where one report can set it", () => {
    expect(unpricedVenueTrustLine(true)).toMatch(/goes on the map/);
    expect(unpricedVenueTrustLine(false)).not.toMatch(/goes on the map/);
  });
});
