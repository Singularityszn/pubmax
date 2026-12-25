import { describe, expect, it } from "vitest";

import {
  drinkLensCoverageNote,
  drinkLensUnknownRowLabel,
  experienceLensSummary,
  filterVenuesForExperienceLens,
  lensPriceForVenue,
  type MapLensPrice,
  NO_ALCOHOL_LENS_PRICE_NOUN,
  trustedDrinkLensPrices,
  trustedNoAlcoholLensPrices,
} from "@/lib/mapExperienceLens";
import {
  type CommunityPrice,
} from "@/lib/communityPrice";
import type { Venue } from "@/lib/venues";

function venue(overrides: Partial<Venue> = {}): Venue {
  return {
    id: "pub-1",
    name: "The Test Arms",
    address: "Somewhere",
    latitude: 51.5,
    longitude: -0.1,
    primaryBorough: "Southwark",
    visibleBoroughs: [],
    prices: [],
    cheapestPrice: 6.2,
    cheapestPint: "Lager",
    averagePrice: 6.2,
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
    kind: "pub",
    ...overrides,
  } as Venue;
}

function price(
  drinkCategory: CommunityPrice["drinkCategory"],
  priceGbp: number,
  overrides: Partial<CommunityPrice> = {},
): CommunityPrice {
  return {
    venueId: "pub-1",
    drinkCategory,
    priceGbp,
    submittedAt: 2_000,
    source: "community",
    corroborations: 2,
    mapCandidate: { priceGbp, submittedAt: 2_000, corroborations: 2 },
    ...overrides,
  };
}

describe("no-alcohol lens price policy", () => {
  it("accepts only current corroborated soft-drink and alcohol-free candidates", () => {
    const rows = new Map<string, CommunityPrice[]>([
      ["pub-1", [
        price("beer", 6.2),
        price("soft-drink", 3.2),
        price("alcohol-free", 5, {
          corroborations: 1,
          mapCandidate: { priceGbp: 5, submittedAt: 2_000, corroborations: 1 },
        }),
      ]],
    ]);

    expect(trustedNoAlcoholLensPrices(rows).get("pub-1")).toMatchObject({
      venueId: "pub-1",
      category: "soft-drink",
      priceGbp: 3.2,
      submittedAt: 2_000,
    });
  });

  it("chooses the cheapest trusted no-alcohol option, then the fresher tie", () => {
    const rows = new Map<string, CommunityPrice[]>([
      ["pub-1", [
        price("soft-drink", 3.2, {
          submittedAt: 1_000,
          mapCandidate: { priceGbp: 3.2, submittedAt: 1_000, corroborations: 2 },
        }),
        price("alcohol-free", 4.8),
      ]],
      ["pub-2", [
        price("soft-drink", 3.2, {
          venueId: "pub-2",
          submittedAt: 1_000,
          mapCandidate: { priceGbp: 3.2, submittedAt: 1_000, corroborations: 2 },
        }),
        price("alcohol-free", 3.2, {
          venueId: "pub-2",
          submittedAt: 2_000,
          mapCandidate: { priceGbp: 3.2, submittedAt: 2_000, corroborations: 2 },
        }),
      ]],
    ]);

    const result = trustedNoAlcoholLensPrices(rows);
    expect(result.get("pub-1")?.category).toBe("soft-drink");
    expect(result.get("pub-2")?.category).toBe("alcohol-free");
  });
});

describe("selected drink lens price policy", () => {
  it("keeps only trusted prices for the selected category", () => {
    const rows = new Map<string, CommunityPrice[]>([
      ["trusted", [
        price("whisky", 6, { venueId: "trusted" }),
        price("wine", 8, { venueId: "trusted" }),
      ]],
      ["uncorroborated", [
        price("whisky", 5, {
          venueId: "uncorroborated",
          corroborations: 1,
          mapCandidate: { priceGbp: 5, submittedAt: 2_000, corroborations: 1 },
        }),
      ]],
      ["wine-only", [price("wine", 7, { venueId: "wine-only" })]],
    ]);

    const result = trustedDrinkLensPrices(rows, "whisky");

    expect(result.get("trusted")).toMatchObject({
      venueId: "trusted",
      category: "whisky",
      categoryLabel: "Whisky",
      priceGbp: 6,
    });
    expect(result.has("uncorroborated")).toBe(false);
    expect(result.has("wine-only")).toBe(false);
  });
});

describe("experience lens venue membership and presentation", () => {
  const pub = venue();
  const knownNoAlcohol = venue({
    id: "known",
    amenities: { ...venue().amenities, nonAlcoholic: true },
  });
  const food = venue({
    id: "food",
    kind: "food",
    cheapestPrice: 9.5,
    anchorLabel: "Halloumi wrap",
    anchorObservedAt: "2026-07-20",
    anchorSourceUrl: "https://example.com/menu",
  });
  const restaurantUnknown = venue({
    id: "restaurant",
    kind: "restaurant",
    cheapestPrice: 14,
    anchorLabel: undefined,
    anchorObservedAt: undefined,
    anchorSourceUrl: undefined,
  });
  const lensPrices = new Map([
    ["pub-1", {
      venueId: "pub-1",
      category: "soft-drink" as const,
      categoryLabel: "Soft drinks",
      priceGbp: 3.2,
      submittedAt: 2_000,
      source: "community" as const,
    }],
  ]);

  it("shows known no-alcohol pubs plus food places, and leaves food-unknown pubs out of food view", () => {
    const all = [pub, knownNoAlcohol, food, restaurantUnknown];
    expect(
      filterVenuesForExperienceLens(all, "no-alcohol", lensPrices).map((row) => row.id),
    ).toEqual(["pub-1", "known", "food", "restaurant"]);
    expect(
      filterVenuesForExperienceLens(all, "food", lensPrices).map((row) => row.id),
    ).toEqual(["food", "restaurant"]);
  });

  it("shows no-alcohol community prices and only complete sourced food anchors", () => {
    expect(lensPriceForVenue(pub, "no-alcohol", lensPrices)).toMatchObject({
      priceGbp: 3.2,
      categoryLabel: "Soft drinks",
      source: "community",
    });
    expect(lensPriceForVenue(food, "food", lensPrices)).toMatchObject({
      priceGbp: 9.5,
      categoryLabel: "Halloumi wrap",
      source: "sourced-anchor",
    });
    expect(lensPriceForVenue(restaurantUnknown, "food", lensPrices)).toBeNull();
  });

  it("states honest empty and degraded results", () => {
    expect(experienceLensSummary("no-alcohol", 0, 1, "ready")).toBe(
      "No alcohol-free or soft drink prices logged here yet. Food venues still show menu prices we have.",
    );
    expect(experienceLensSummary("no-alcohol", 0, 1, "degraded")).toBe(
      "Could not load alcohol-free or soft drink prices right now. Food venues still show menu prices we have.",
    );
    expect(experienceLensSummary("food", 0, 0, "ready")).toBe(
      "Food venues shown. Open Menu for dish prices we have.",
    );
    expect(experienceLensSummary("food", 0, 1, "ready")).toBe(
      "1 menu price we have shown.",
    );
    expect(experienceLensSummary("food", 0, 37, "ready")).toBe(
      "37 menu prices we have shown.",
    );
  });
});

describe("drinkLensUnknownRowLabel — a row read on its own", () => {
  it("never lets an unreadable index claim nothing was logged", () => {
    for (const status of ["degraded", "loading", "idle"] as const) {
      expect(drinkLensUnknownRowLabel("whisky", status)).not.toContain(
        "logged",
      );
    }
  });
});

describe("one lens, one name", () => {
  const statuses = ["idle", "loading", "ready", "partial", "degraded"] as const;

  it("names the no-alcohol lens the same way in every sentence", () => {
    // The lens control sits beside the map while the venue list and its rows
    // are open, so a second ordering of the same two drinks reads as a second
    // lens. Every sentence derives its noun from the one constant.
    for (const status of statuses) {
      for (const count of [0, 1, 4]) {
        const summary = experienceLensSummary(
          "no-alcohol",
          count,
          1,
          status,
        );
        if (count === 0 && (status === "idle" || status === "loading")) {
          expect(summary).toBe("Loading… Food venues are already shown.");
        } else {
          expect(summary).toContain(NO_ALCOHOL_LENS_PRICE_NOUN);
        }
      }
      expect(
        drinkLensUnknownRowLabel(NO_ALCOHOL_LENS_PRICE_NOUN, status),
      ).toContain(NO_ALCOHOL_LENS_PRICE_NOUN);
      const note = drinkLensCoverageNote(NO_ALCOHOL_LENS_PRICE_NOUN, status);
      if (status === "idle" || status === "loading") expect(note).toBe("Loading…");
      else if (note !== null) expect(note).toContain(NO_ALCOHOL_LENS_PRICE_NOUN);
    }
  });
});

describe("who the no-alcohol view has to answer for", () => {
  const noAlcoholPrices = new Map<string, MapLensPrice>();

  it("still refuses to call a non-pub anchor a pint price", () => {
    // Loading a non-pub venue's community rows must not move the pint lane:
    // a food venue's own figure stays a sourced anchor, named as one.
    const restaurant = venue({
      id: "restaurant-1",
      kind: "restaurant",
      cheapestPrice: 12.5,
      anchorLabel: "Signature plate",
      anchorObservedAt: "2026-07-20",
      anchorSourceUrl: "https://example.com/menu",
    });
    const price = lensPriceForVenue(restaurant, "no-alcohol", noAlcoholPrices);
    expect(price?.source).toBe("sourced-anchor");
    expect(price?.category).toBeNull();
    expect(price?.categoryLabel).not.toMatch(/pint/i);
  });
});
