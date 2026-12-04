import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import UnverifiedPubSheet, { HarvestOverlayFields } from "@/components/map/UnverifiedPubSheet";
import type { CommunityPricesState } from "@/components/map/useCommunityPrices";
import type { CommunityPrice } from "@/lib/communityPrice";
import type {
  MapExperienceLens,
  VenuePriceReadStatus,
} from "@/lib/mapExperienceLens";
import type { UkBasePub } from "@/lib/ukBasePubs";

vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => ({
    user: { id: "signed-in-drinker" },
    handle: "night_owl",
    identityResolved: true,
    loading: false,
    configured: true,
  }),
}));

const pub: UkBasePub = {
  id: "venue-uk-n123",
  name: "The Test Arms",
  address: "1 Test Street",
  lat: 53.8008,
  lng: -1.5491,
  curatedVenueId: "",
  kind: "pub",
};

function state(
  rows: CommunityPrice[],
  known = true,
  readStatus: VenuePriceReadStatus = known ? "ready" : "loading",
): CommunityPricesState {
  return {
    byVenueId: known ? new Map([[pub.id, rows]]) : new Map(),
    signalsByVenueId: new Map(),
    freshestByVenueId: new Map(),
    noAlcoholIndexStatus: "idle",
    provisionalBaseVenueIds: new Set(),
    loadProvisionalBaseVenues: () => {},
    loadVenue: () => {},
    venuePriceStatus: new Map([[pub.id, readStatus]]),
    loadNoAlcoholIndex: () => {},
    loadDrinkCategoryIndex: () => {},
    drinkCategoryIndexStatus: new Map(),
    submit: async () => ({ ok: true, attribution: { status: "anonymous" }, price: null, pintTrust: null, confirmationOutcome: null }),
    submitVenueSignal: async () => ({ ok: true }),
    submitting: false,
    reportPrice: () => {},
    reportedIds: new Set<string>(),
  };
}

function renderSheet(
  rows: CommunityPrice[],
  experienceLens: MapExperienceLens = "all",
  readStatus: VenuePriceReadStatus = "ready",
  drinkLensCategory: CommunityPrice["drinkCategory"] | null = null,
) {
  return renderToStaticMarkup(
    createElement(UnverifiedPubSheet, {
      pub,
      communityPrices: state(rows, true, readStatus),
      experienceLens,
      drinkLensCategory,
    }),
  );
}

// NOTE ON WHAT IS *NOT* TESTED HERE. The `key={pub.id}` that resets the price
// form when the selection moves straight from one base pub to another is
// deliberately NOT asserted in this file. Vitest runs in a node environment
// (vitest.config.mts) with no DOM, so the only thing reachable from here is the
// React element's key - a shape assertion that passes whether or not the form
// actually clears. That test cannot fail for the reason it claims to guard.
// The real A-to-B transition is driven through one mounted sheet in a real
// browser, in e2e/map-uk-base-layer.spec.ts.

describe("UnverifiedPubSheet", () => {
  it.each([
    ["2026-10-01T12:00:00Z", true],
    ["2026-12-01T12:00:00Z", false],
  ] as const)("preserves the community summary's age for %s", (observedAt, aging) => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-02T12:00:00Z"));
    onTestFinished(() => clock.mockRestore());
    const html = renderSheet([{
      venueId: pub.id,
      drinkCategory: "beer",
      priceGbp: 4.5,
      submittedAt: Date.parse(observedAt),
      source: "community",
      corroborations: 2,
    }]);
    expect(html).toContain("£4.50");
    expect(html.includes("priceBadge--aging")).toBe(aging);
    expect(html.includes('class="sr-only"> · may have changed')).toBe(aging);
    expect(html).not.toContain(observedAt);
    expect(html).not.toContain("Price reported");
  });

  it("holds a signed-in base-pub form while its price mission loads", () => {
    const html = renderSheet([]);

    expect(html).toContain("Checking...");
    expect(html).not.toContain(">Log it<");
    expect(html).not.toContain("moves the map");
    expect(html).not.toContain("colour");
  });

  it("never flashes no-price framing while a stored price reloads", () => {
    const stored: CommunityPrice = {
      venueId: pub.id,
      drinkCategory: "beer",
      priceGbp: 4.6,
      submittedAt: Date.now(),
      source: "community",
      corroborations: 1,
    };
    const frames = [
      renderToStaticMarkup(
        createElement(UnverifiedPubSheet, {
          pub,
          communityPrices: state([], false),
        }),
      ),
      renderToStaticMarkup(
        createElement(UnverifiedPubSheet, {
          pub,
          communityPrices: state([stored]),
        }),
      ),
    ];

    for (const html of frames) {
      expect(html).not.toContain("No price yet");
      expect(html).not.toContain("Nobody has logged");
    }
    expect(frames[0]).toContain("Checking community prices");
    expect(frames[1]).toContain("£4.60");
  });

  it("renders the stored price without attribution or no-price framing", ({ onTestFinished }) => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-11-10T12:00:00Z"));
    onTestFinished(() => clock.mockRestore());
    const html = renderToStaticMarkup(
      createElement(UnverifiedPubSheet, {
        pub,
        communityPrices: state([
          {
            venueId: pub.id,
            drinkCategory: "beer",
            priceGbp: 4.6,
            submittedAt: Date.parse("2026-11-09T12:00:00Z"),
            source: "community",
            corroborations: 1,
          },
        ]),
      }),
    );

    expect(html).toContain("£4.60");
    expect(html).not.toContain("Price reported 9 Nov · community");
    expect(html).not.toContain("Logged by a PUBMAXXER");
    expect(html).not.toContain("No price yet");
    expect(html).not.toContain("Nobody has logged");
  });

  it("shows only no-alcohol rows and an honest empty state in that lens", () => {
    const beer: CommunityPrice = {
      venueId: pub.id,
      drinkCategory: "beer",
      priceGbp: 5.8,
      submittedAt: Date.now(),
      source: "community",
      corroborations: 2,
    };
    const softDrink: CommunityPrice = {
      venueId: pub.id,
      drinkCategory: "soft-drink",
      priceGbp: 2.9,
      submittedAt: Date.now() - 1,
      source: "community",
      corroborations: 2,
    };

    const priced = renderSheet([beer, softDrink], "no-alcohol");
    expect(priced).toContain("£2.90");
    expect(priced).not.toContain("£5.80");

    const empty = renderSheet([beer], "no-alcohol");
    expect(empty).toContain("Checking regular alcohol-free or soft drink prices logged here.");
    expect(empty).not.toContain("£5.80");
  });

  it("shows only the drink-lens category and names coffee empties honestly", () => {
    const beer: CommunityPrice = {
      venueId: pub.id,
      drinkCategory: "beer",
      priceGbp: 5.8,
      submittedAt: Date.now(),
      source: "community",
      corroborations: 2,
    };
    const coffee: CommunityPrice = {
      venueId: pub.id,
      drinkCategory: "coffee",
      priceGbp: 3.2,
      submittedAt: Date.now() - 1,
      source: "community",
      corroborations: 2,
    };

    const priced = renderSheet([beer, coffee], "all", "ready", "coffee");
    expect(priced).toContain("£3.20");
    expect(priced).not.toContain("£5.80");

    const empty = renderSheet([beer], "all", "ready", "coffee");
    expect(empty).toContain("Checking regular coffee prices logged here.");
    expect(empty).not.toContain("£5.80");
    expect(empty).not.toContain("alcohol-free or soft drink");
    expect(empty).not.toContain("Nobody has logged");

    const loading = renderSheet([], "all", "loading", "coffee");
    expect(loading).toContain("Checking regular coffee prices logged here.");
    expect(loading).not.toContain("No regular coffee price logged here yet.");

    const degraded = renderSheet([], "all", "degraded", "coffee");
    expect(degraded).toContain("could not read this pub");
    expect(degraded).toContain("regular coffee prices just now");
    expect(degraded).not.toContain("No regular coffee price logged here yet.");
  });

  it("never shows a beer price in the food view", () => {
    const html = renderSheet(
      [
        {
          venueId: pub.id,
          drinkCategory: "beer",
          priceGbp: 5.8,
          submittedAt: Date.now(),
          source: "community",
          corroborations: 2,
        },
      ],
      "food",
    );

    expect(html).toContain("No sourced food price recorded here.");
    expect(html).not.toContain("£5.80");
  });

  it("names the base pin mark without promising the pin a colour", () => {
    const html = renderToStaticMarkup(
      createElement(UnverifiedPubSheet, {
        pub,
        communityPrices: state([
          {
            venueId: pub.id,
            drinkCategory: "beer",
            priceGbp: 4.6,
            submittedAt: Date.now(),
            source: "community",
            corroborations: 1,
          },
        ]),
      }),
    );

    // The mark is real and the reader can go and look at it, so the sheet says
    // so. The pin COLOUR is not: base features carry no band and no pin price
    // label, so no wording here may offer one for a second report.
    expect(html).not.toContain("Marked on the map as unconfirmed");
    expect(html).toContain("confirms the figure here");
    expect(html).not.toContain("moves the map");
    expect(html).not.toContain("colour");
    expect(html).not.toContain("On the map</span>");
  });

  it("never calls a failed read an empty pub", () => {
    // "Nobody has logged a price here" is a fact about the pub. A read that
    // could not answer is a fact about us, and the two must not share a line.
    const html = renderToStaticMarkup(
      createElement(UnverifiedPubSheet, {
        pub,
        communityPrices: state([], false, "degraded"),
      }),
    );

    expect(html).toContain("could not read what has been logged here");
    expect(html).toContain("Prices unread");
    expect(html).not.toContain("Nobody has logged");
    expect(html).not.toContain("Checking community prices");
  });

  it("keeps the no-alcohol empty state behind an answered read", () => {
    const pending = renderSheet([], "no-alcohol", "loading");
    expect(pending).toContain("Checking community prices");
    expect(pending).not.toContain("price logged here yet");

    const failed = renderSheet([], "no-alcohol", "degraded");
    expect(failed).toContain("could not read what has been logged here");
    expect(failed).not.toContain("price logged here yet");
  });

  it("waits for listed prices when only community absence is known", () => {
    const html = renderToStaticMarkup(
      createElement(UnverifiedPubSheet, {
        pub,
        communityPrices: state([]),
      }),
    );

    expect(html).not.toContain("No price yet");
    expect(html).not.toContain("Nobody has logged");
    expect(html).toContain("Checking community prices");
  });

  it("does not claim overlay absence on first paint", () => {
    const html = renderSheet([]);
    expect(html).not.toContain("Pub website");
    expect(html).not.toContain("Look at the menu");
    expect(html).not.toContain("no history");
  });

  it("prints https website, menu, and cited lore only", () => {
    const html = renderToStaticMarkup(
      createElement(HarvestOverlayFields, {
        overlay: {
          website: "https://redlion.example/",
          menuUrl: "https://redlion.example/menu",
          lore: {
            source: "web",
            fact: "The Red Lion in Clapham has stood on the common since the eighteenth century.",
            sourceRef: "https://history.example/red-lion-clapham",
          },
        },
      }),
    );
    expect(html).toContain("https://redlion.example/");
    expect(html).toContain("Pub website");
    expect(html).toContain("Look at the menu");
    expect(html).toContain("The Red Lion in Clapham");
    expect(html).toContain("https://history.example/red-lion-clapham");
    expect(html).not.toMatch(/href="http:\/\//);
  });
});
