import { describe, expect, it } from "vitest";

import {
  firstDropComposerIntent,
  firstDropNudgeCopy,
  isVenueUnpriced,
} from "@/lib/firstDropNudge";
import type { Venue } from "@/lib/venues";
import type { PricedVenue } from "@/lib/priceUpdates";
import type { CommunityPrice } from "@/lib/communityPrice";
import { mapPaintedPint } from "@/lib/overviewDisplayablePint";
import { venuePriceLane } from "@/lib/venuePriceLane";

// Minimal Venue factory (same shape used across the map tests). Defaults are the
// fully-unpriced case so each test overrides only the price field it exercises.
function makeVenue(overrides: Partial<Venue> = {}): Venue {
  return {
    id: "venue-1",
    name: "The Test Arms",
    address: "Somewhere",
    latitude: 51.5,
    longitude: -0.1,
    primaryBorough: "Barking and Dagenham",
    visibleBoroughs: [],
    prices: [],
    cheapestPrice: null,
    cheapestPint: "",
    averagePrice: null,
    hasStory: false,
    latestContributorPrice: null,
    latestContributorAt: null,
    amenities: {
      food: false,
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
    website: "",
    bookingLink: "",
    imageUrl: "",
    description: "",
    dataQualityNotes: [],
    sourceDatasets: [],
    curation: {},
    ...overrides,
  } as Venue;
}

describe("isVenueUnpriced — first-drop gate", () => {
  it("is true only when no source has a price (the 658-unpriced case)", () => {
    expect(isVenueUnpriced(makeVenue(), null)).toBe(true);
    expect(isVenueUnpriced(makeVenue(), undefined)).toBe(true);
  });

  it("is false when a live contributor price exists", () => {
    expect(isVenueUnpriced(makeVenue(), 5.4)).toBe(false);
    // A zero price still counts as a price — only null/undefined are unpriced.
    expect(isVenueUnpriced(makeVenue(), 0)).toBe(false);
  });

  it("is false when a baseline dataset price is on record", () => {
    expect(isVenueUnpriced(makeVenue({ cheapestPrice: 6.2 }), null)).toBe(false);
  });

  it("is false when a sourced first-party price won precedence", () => {
    const priced = makeVenue() as PricedVenue;
    priced.sourcedPrice = {
      provenance: "sourced",
      sourceLabel: "pub.example",
      sourceUrl: "https://pub.example",
      // A sourced price is current for 180 days (lib/priceTier.ts).
      observedAt: new Date(Date.now() - 86_400_000).toISOString().slice(0, 10),
    };
    expect(isVenueUnpriced(priced, null)).toBe(false);
  });

  it("mirrors the overview precedence: contributor beats the empty gate", () => {
    // Even with cheapestPrice null, a contributor price means we are priced.
    expect(isVenueUnpriced(makeVenue({ cheapestPrice: null }), 4.9)).toBe(false);
  });
});

describe("a pub whose pin paints a community pint is never unpriced", () => {
  const NOW = Date.UTC(2026, 11, 3, 20, 0, 0);
  const estimate = { priceGbp: 5.1, basis: "zone median", sampleSize: 12, computedAt: "2026-11-01" };
  const beer = (over: Partial<CommunityPrice>): CommunityPrice => ({
    venueId: "venue-1",
    drinkCategory: "beer",
    priceGbp: 4.4,
    submittedAt: NOW - 60_000,
    source: "community",
    corroborations: 1,
    ...over,
  });
  // The pin's own rule (mergeCommunityPriceSignals): a lone account pint paints
  // an estimate-only pub, and so does a corroborated pint. Either way the price
  // area must print that figure, not an estimate or a first-drop invitation.
  const painting = [
    ["a lone account pint", [beer({ accountVerified: true })]],
    ["a corroborated pint", [beer({ corroborations: 2 })]],
  ] as const;

  it.each(painting)("prints %s as the drinker lane", (_label, communityRows) => {
    const painted = mapPaintedPint({
      latestContributorPrice: null,
      communityRows,
      replacesEstimate: true,
      now: NOW,
    });
    // Dated by the report, so a price logged a minute ago never reads as aging.
    expect(painted).toEqual({ priceGbp: 4.4, observedAt: NOW - 60_000 });
    const pint = painted?.priceGbp;
    expect(venuePriceLane(makeVenue(), pint, null, { estimate }, null, null, null, NOW)).toEqual({
      lane: "contributor",
      contributorPrice: 4.4,
    });
    expect(isVenueUnpriced(makeVenue(), pint)).toBe(false);
  });

  it("leaves a lone report that does not paint the pin out of the lane", () => {
    // A lone report from no account never paints, so the pub keeps its estimate.
    const pint = mapPaintedPint({
      latestContributorPrice: null,
      communityRows: [beer({})],
      replacesEstimate: true,
      now: NOW,
    });
    expect(pint).toBeNull();
    expect(venuePriceLane(makeVenue(), null, null, { estimate }, null, null, null, NOW)?.lane).toBe("estimate");
  });
});

describe("firstDropNudgeCopy — dry London variants", () => {
  it("is deterministic per venue id (stable across renders)", () => {
    expect(firstDropNudgeCopy("venue-42")).toEqual(firstDropNudgeCopy("venue-42"));
  });

  it("always offers a community-price CTA", () => {
    for (const id of ["a", "venue-1", "osm-9987", "long-venue-id-xyz", ""]) {
      const copy = firstDropNudgeCopy(id);
      expect(copy.line.length).toBeGreaterThan(0);
      expect(copy.cta).toBe("Log tonight's price");
    }
  });

  it("spreads across the variant set (not one repeated string)", () => {
    const ids = Array.from({ length: 40 }, (_, i) => `venue-${i}`);
    const lines = new Set(ids.map((id) => firstDropNudgeCopy(id).line));
    expect(lines.size).toBeGreaterThan(1);
  });
});

describe("firstDropComposerIntent — composer prefill params", () => {
  it("targets the Pints tab, opens the composer, carries the venue id", () => {
    expect(firstDropComposerIntent("venue-7")).toEqual({
      venueId: "venue-7",
      tab: "pints",
      openComposer: true,
    });
  });
});
