// @vitest-environment jsdom

import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import VenueOverviewTab from "@/components/map/inspector/VenueOverviewTab";
import type { CommunityPricesState } from "@/components/map/useCommunityPrices";
import { slimVenueToPin } from "@/lib/slimPins";
import type { VenueKind } from "@/lib/venues";

// THE OVERVIEW IS FIVE FOLDS (launch UX V1, 30 Oct 2026). The table in
// lib/venueOverviewFolds.ts is the order and every summary word; this file
// pins the table, then the rendered sheet against it.

const noop = () => {};

function communityPrices(venueId: string): CommunityPricesState {
  return {
    byVenueId: new Map([[venueId, []]]),
    signalsByVenueId: new Map(),
    freshestByVenueId: new Map(),
    venuePriceStatus: new Map([[venueId, "ready"]]),
    noAlcoholIndexStatus: "idle",
    loadNoAlcoholIndex: noop,
    loadDrinkCategoryIndex: noop,
    drinkCategoryIndexStatus: new Map(),
    provisionalBaseVenueIds: new Set(),
    loadProvisionalBaseVenues: noop,
    loadVenue: noop,
    submit: async () => ({ ok: false, error: "Not submitted", reason: "rejected" }),
    submitVenueSignal: async () => ({ ok: true }),
    submitting: false,
    reportPrice: noop,
    reportedIds: new Set(),
  };
}

function props(
  kind: VenueKind = "pub",
  over: Partial<ComponentProps<typeof VenueOverviewTab>> = {},
): ComponentProps<typeof VenueOverviewTab> {
  // A synthetic pub, not an observation about a real one.
  const venueId = `synthetic-fold-${kind}`;
  return {
    venue: slimVenueToPin({
      id: venueId,
      name: "The Synthetic Fold",
      lat: 51.52,
      lng: -0.11,
      borough: "Camden",
      zone: 2,
      cheapestPrice: 4.8,
      kind,
    }),
    tab: "overview",
    cityId: "london",
    latestContributorPrice: null,
    dropReadStatus: "ready",
    communityPrices: communityPrices(venueId),
    experienceLens: "all",
    drinkLensCategory: null,
    presenceState: "idle",
    markPresenceHere: noop,
    leavePresenceHere: () => {},
    userLocation: null,
    locationRequestStatus: "idle",
    onRequestLocation: noop,
    onClearLocation: noop,
    onLogTonightPrice: noop,
    onOpenVisitReports: noop,
    priceEntryAllowed: false,
    priceSignInRequested: false,
    priceAuthLoading: false,
    priceFocusRequest: 0,
    ...over,
  };
}

function render(input: ComponentProps<typeof VenueOverviewTab>): HTMLElement {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(createElement(VenueOverviewTab, input));
  return host;
}

describe("the Overview fold table", () => {
  it.each(["coffee", "alcohol-free", "wine", "cocktail"] as const)("does not claim absence below a shown %s price", (drinkLensCategory) => {
    const host = render(props("pub", { drinkLensCategory, lensPriceShown: true, lensPriceStatus: "ready" }));
    expect(host.textContent).not.toMatch(/No matching regular .* price here yet/i);
  });
  it("keeps one desktop log action beside a named pint without asking to confirm the pub's cheapest beer", () => {
    const input = props("pub", { drinkLensCategory: "beer", lensNoun: "Guinness", lensPriceShown: true, lensPriceStatus: "ready" });
    const host = render(input);
    expect(host.querySelectorAll("[data-price-door=log]")).toHaveLength(1);
    expect(host.querySelector("[data-price-door=confirm]")).toBeNull();
    expect(render({ ...input, phonePrice: true }).querySelector("[data-price-door=log]")).toBeNull();
  });
  it("waits for the selected drink index before claiming absence", () => {
    const host = render(props("pub", { drinkLensCategory: "coffee", lensPriceShown: false, lensPriceStatus: "loading" }));
    expect(host.textContent).not.toMatch(/No matching regular coffee price here yet/i);
    expect(host.textContent).toContain("Loading");
  });
  it.each([false, true])("keeps the tea question separate from a soft drink report (report present: %s)", (hasReport) => {
    const input = props("pub", { drinkLensCategory: "soft-drink", lensNoun: "tea", lensPriceStatus: "ready" });
    if (hasReport) {
      const venueId = input.venue.id;
      input.communityPrices.byVenueId.set(venueId, [
        { venueId, drinkCategory: "soft-drink", priceGbp: 2.6, submittedAt: 1, source: "community" },
      ]);
    }
    const host = render(input);
    expect(host.textContent).toContain("No matching tea price here yet.");
    expect(host.querySelector(".venueDrinkPricesLog")).toBeNull();
    if (hasReport) expect(host.querySelector(".venueDrinkPrices")?.textContent).toContain("£2.60");
  });
});

it.each([
  ["a cheap pint with a publisher and a day", 2.99, "2026-10-19", 1],
  ["a cheap pint with no day", 2.99, "", 0],
  ["a dear pint", 8.4, "2026-10-19", 0],
])("offers Share this pint on a listed price: %s", (_case, price, observedAt, buttons) => {
  const input = props();
  Object.assign(input.venue, {
    cheapestPrice: price, prices: [], priceSource: "Evidence publisher", priceObservedAt: observedAt,
    bundlePrices: { listed: { priceGbp: price, sourceUrl: "https://example.com/price", publisher: "Evidence publisher", observedAt } },
  });
  const block = render(input).querySelector(".contributorPrice")!;
  expect(block.querySelector(".priceBadge")?.textContent).toContain(`£${price.toFixed(2)}`);
  expect([...block.querySelectorAll("button")].filter((button) => button.textContent === "Share this pint")).toHaveLength(buttons);
});
