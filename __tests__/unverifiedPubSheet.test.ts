import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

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

it("opens the actual club with its own links and no pub price or deal form", () => {
  const club: UkBasePub = {
    id: "venue-uk-n6979189202", name: "Brighton Music Hall", address: "127-131, King's Road Arches, Brighton, BN1 2FN",
    lat: 50.82073, lng: -0.14664, kind: "club", curatedVenueId: "",
  };
  const html = renderToStaticMarkup(createElement(UnverifiedPubSheet, { pub: club, communityPrices: state([]), priceRequested: true }));
  expect(html).toContain("Club");
  expect(html).toContain("Brighton Music Hall");
  expect(html).toContain("/pubs/venue-uk-n6979189202");
  expect(html).toContain("5%");
  expect(html).toContain("OpenStreetMap");
  expect(html).not.toMatch(/Pub page|timed deal|Log what|Pint price|Add a price|No price yet|Submit price/i);
});

it("shows London's menu without Brighton's live music contribution or a pub write", () => {
  const club: UkBasePub = {
    id: "venue-uk-n2993795433", name: "The Roxy", address: "3-5, Rathbone Place, London, W1T 1HJ",
    lat: 51.51662, lng: -0.13307, kind: "club", curatedVenueId: "",
  };
  const html = renderToStaticMarkup(createElement(UnverifiedPubSheet, { pub: club, communityPrices: state([]), priceRequested: true }));
  expect(html).toContain("Club · London");
  expect(html).toContain("https://www.theroxy.co.uk/food-and-drink");
  expect(html).toContain("/pubs/venue-uk-n2993795433");
  expect(html).not.toMatch(/Brighton|5%|Pint price|Log what|Submit price/);
});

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
      expect(html).not.toContain("No regular drink prices yet");
    }
    expect(frames[0]).not.toContain("Checking community prices");
    expect(frames[1]).toContain("£4.60");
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
    expect(empty).not.toContain("£5.80");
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

    expect(html).toContain("Couldn’t load prices");
    expect(html).toContain("Couldn&#x27;t load prices");
    expect(html).not.toContain("No regular drink prices yet");
    expect(html).not.toContain("Checking community prices");
  });

  it("prints https website, menu, and cited lore only", () => {
    const html = renderToStaticMarkup(
      createElement(HarvestOverlayFields, { venueId: "venue-uk-n1",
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
