import { describe, expect, it } from "vitest";

import {
  readCommunityPriceAttribution,
  readVenueSignalLoad,
  readVenuePriceLoad,
  rollbackOptimisticPrice,
} from "@/components/map/useCommunityPrices";
import type { CommunityPrice } from "@/lib/communityPrice";
import type { CommunityVenueSignal } from "@/lib/communityVenueSignals";

const storedBeer: CommunityPrice = {
  venueId: "venue-uk-n123",
  drinkCategory: "beer",
  priceGbp: 4.6,
  submittedAt: 2_000,
  source: "community",
  corroborations: 1,
};

const optimisticBeer: CommunityPrice = {
  venueId: "venue-uk-n123",
  drinkCategory: "beer",
  priceGbp: 5.2,
  submittedAt: 3_000,
  source: "community",
  corroborations: 1,
};

describe("community price client state", () => {
  it("trusts only a server-confirmed contributor attribution", () => {
    expect(
      readCommunityPriceAttribution({
        status: "credited",
        handle: "@Night_Owl",
      }),
    ).toEqual({ status: "credited", handle: "night_owl" });
    expect(
      readCommunityPriceAttribution({
        status: "credited",
        handle: "",
      }),
    ).toEqual({ status: "anonymous" });
    expect(readCommunityPriceAttribution(null)).toEqual({
      status: "anonymous",
    });
  });
  it("keeps a degraded empty read unknown instead of confirming no price", () => {
    expect(readVenuePriceLoad({ prices: [], degraded: true })).toEqual({
      status: "degraded",
      prices: [],
    });
    expect(readVenuePriceLoad({ prices: [] })).toEqual({
      status: "ready",
      prices: [],
    });
  });

  it("rolls back only its optimistic row after a concurrent read", () => {
    const storedWine: CommunityPrice = {
      venueId: "venue-uk-n123",
      drinkCategory: "wine",
      priceGbp: 8.5,
      submittedAt: 2_500,
      source: "community",
      corroborations: 1,
    };

    expect(
      rollbackOptimisticPrice(
        [optimisticBeer, storedWine],
        optimisticBeer,
        [storedBeer, storedWine],
        true,
      ),
    ).toEqual([storedWine, storedBeer]);
  });
});

describe("community venue signal client state", () => {
  const stored: CommunityVenueSignal = {
    venueId: "venue-xjf3n0",
    signalKey: "step-free-venue",
    signalValue: "steps",
    submittedAt: 2_000,
    source: "community",
    corroborations: 1,
    establishedCandidate: {
      signalValue: "step-free",
      submittedAt: 1_000,
      corroborations: 2,
    },
  };

  it("keeps the observation id a reader can flag", () => {
    expect(
      readVenueSignalLoad({ signals: [{ ...stored, id: "obs-1" }] }),
    ).toEqual({
      status: "ready",
      signals: [{ ...stored, id: "obs-1" }],
    });
  });
});
