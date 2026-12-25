// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import VenueOverviewTab from "@/components/map/inspector/VenueOverviewTab";
import UnverifiedPubSheet from "@/components/map/UnverifiedPubSheet";
import type { CommunityPricesState } from "@/components/map/useCommunityPrices";
import type { CommunityPrice } from "@/lib/communityPrice";
import type {
  MapExperienceLens as ExperienceLens,
  VenuePriceReadStatus,
} from "@/lib/mapExperienceLens";
import { slimVenueToPin } from "@/lib/slimPins";
import type { VenueDropReadStatus } from "@/lib/venueDropRead";
import type { DrinkCategory } from "@/lib/drinks";
import type { VenueKind } from "@/lib/venues";
import * as dealPrices from "@/components/map/useDealPrices";

describe("MapExperienceLens", () => {
  it("keeps the selected drink category on timed deals in the overview", async () => {
    const venueId = "venue-deal-lens";
    const base = { venueId, measure: "pint" as const, measureLabel: "", priceGbp: 4.5,
      schedule: { days: [5], start: "16:00", end: "19:00" }, reportedAt: new Date().toISOString(),
      endDate: null, conditions: "With a meal" };
    const read = vi.spyOn(dealPrices, "useDealPrices").mockReturnValue({
      status: "ready", venueId, deals: [
        { ...base, id: "lager", drinkCategory: "beer", drink: "Lager" },
        { ...base, id: "coffee", drinkCategory: "coffee", drink: "Coffee" },
      ],
    });
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);
    const noop = () => {};
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    try {
      await act(async () => root.render(createElement(VenueOverviewTab, {
        venue: slimVenueToPin({ id: venueId, name: "The Deal Arms", lat: 51.52, lng: -0.11,
          borough: "Camden", cheapestPrice: null, kind: "pub" }),
        tab: "overview", cityId: "london", latestContributorPrice: null,
        communityPrices: {
          byVenueId: new Map(), signalsByVenueId: new Map(), freshestByVenueId: new Map(),
          noAlcoholIndexStatus: "idle", loadNoAlcoholIndex: noop, loadDrinkCategoryIndex: noop,
          drinkCategoryIndexStatus: new Map(), provisionalBaseVenueIds: new Set(),
          loadProvisionalBaseVenues: noop, loadVenue: noop,
          venuePriceStatus: new Map([[venueId, "ready"]]),
          submit: async () => ({ ok: false, error: "Not submitted", reason: "rejected" }),
          submitVenueSignal: async () => ({ ok: true }), submitting: false,
          reportPrice: noop, reportedIds: new Set(),
        } satisfies CommunityPricesState,
        dropReadStatus: "ready", experienceLens: "all", drinkLensCategory: "coffee",
        presenceState: "idle", markPresenceHere: noop, userLocation: null,
        leavePresenceHere: () => {},
        locationRequestStatus: "idle", onRequestLocation: noop, onClearLocation: noop,
        onLogTonightPrice: noop, onOpenVisitReports: noop, priceEntryAllowed: false,
        priceSignInRequested: false, priceAuthLoading: false, priceFocusRequest: 0,
      })));
      expect(Array.from(container.querySelectorAll(".dealPriceList strong"), (row) => row.textContent))
        .toEqual(["£4.50 · Coffee · Pint"]);
    } finally {
      await act(async () => root.unmount());
      container.remove();
      read.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("keeps the inspector's no-alcohol empty state behind an answered read", async () => {
    const venueId = "venue-read-state";
    const loadVenue = vi.fn();
    const noop = () => {};
    const prices = (
      status: VenuePriceReadStatus | undefined,
      rows: CommunityPrice[] = [],
    ): CommunityPricesState => ({
      byVenueId: new Map([[venueId, rows]]),
      signalsByVenueId: new Map(),
      freshestByVenueId: new Map(),
      noAlcoholIndexStatus: "idle",
      loadNoAlcoholIndex: noop,
      loadDrinkCategoryIndex: noop,
      drinkCategoryIndexStatus: new Map(),
      provisionalBaseVenueIds: new Set(),
      loadProvisionalBaseVenues: noop,
      loadVenue,
      venuePriceStatus: new Map(status ? [[venueId, status]] : []),
      submit: async () => ({ ok: false, error: "Not submitted", reason: "rejected" }),
      submitVenueSignal: async () => ({ ok: true }),
      submitting: false,
      reportPrice: noop,
      reportedIds: new Set(),
    });
    const overview = (
      status: VenuePriceReadStatus | undefined,
      dropReadStatus: VenueDropReadStatus = "ready",
      experienceLens: ExperienceLens = "no-alcohol",
      kind: VenueKind = "pub",
      rows: CommunityPrice[] = [],
      drinkLensCategory: DrinkCategory | null = null,
    ) => createElement(VenueOverviewTab, {
      venue: slimVenueToPin({
        id: venueId, name: "The Read Arms", lat: 51.52, lng: -0.11,
        borough: "Camden", cheapestPrice: null, kind,
      }),
      tab: "overview",
      cityId: "london",
      latestContributorPrice: null,
      dropReadStatus,
      communityPrices: prices(status, rows),
      experienceLens,
      drinkLensCategory,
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
    });
    const emptyNote = "No matching regular alcohol-free or soft drink price here yet.";
    const container = document.createElement("div");
    const root = createRoot(container);
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    // The base sheet's listed-price and menu read answers: nothing listed here.
    vi.stubGlobal("fetch", vi.fn(async (url: string) => String(url).startsWith("/api/harvest-overlay?")
      ? new Response(JSON.stringify({ listedPriceStatus: "empty" }), { status: 200 })
      : new Response("{}", { status: 503 })));
    const sheetContainer = document.createElement("div");
    const sheetRoot = createRoot(sheetContainer);
    try {
      for (const status of [undefined, "idle", "loading", "degraded", "ready"] as const) {
        await act(async () => root.render(overview(status)));
        const text = container.querySelector(".venueDrinkPrices")?.textContent;
        expect(text).toBeDefined();
        if (status === "ready") {
          expect(text).toContain(emptyNote);
        } else {
          expect(text).not.toContain(emptyNote);
          expect(text).toContain(status === "degraded"
            ? "We could not read this pub's regular alcohol-free or soft drink prices just now."
            : "Loading…");
        }
        await act(async () => sheetRoot.render(createElement(UnverifiedPubSheet, {
          pub: {
            id: venueId, name: "The Read Arms", lat: 51.52, lng: -0.11,
            address: "", curatedVenueId: "", kind: "pub",
          },
          communityPrices: prices(status),
          experienceLens: "no-alcohol",
        })));
        const sheet = sheetContainer.innerHTML;
        if (status === "ready") expect(sheet).toContain(emptyNote);
        else expect(sheet).not.toContain(emptyNote);
        if (status === "degraded") {
          expect(sheet).toContain("We could not read what has been logged here just now.");
        }
      }
      // Beer needs both reads. The no-alcohol view does not depend on Pint Drops.
      for (const [priceStatus, dropStatus, expected] of [
        ["ready", "idle", "Loading…"],
        ["loading", "ready", "Loading…"],
        ["ready", "unavailable", "We could not read this pub's regular beer prices just now."],
        ["degraded", "ready", "We could not read this pub's regular beer prices just now."],
        ["ready", "ready", "No matching regular beer price here yet."],
      ] as const) {
        await act(async () => root.render(overview(priceStatus, dropStatus, "all")));
        expect(container.querySelector(".venueDrinkPrices")?.textContent).toContain(expected);
        if (priceStatus !== "ready" || dropStatus !== "ready") {
          expect(container.querySelector(".venueDrinkPrices")?.textContent)
            .not.toContain("No matching regular beer price here yet.");
        }
      }
      await act(async () => root.render(overview("ready", "unavailable")));
      expect(container.querySelector(".venueDrinkPrices")?.textContent).toContain(emptyNote);
      const loggedRows: CommunityPrice[] = (["alcohol-free", "soft-drink"] as const).map((drinkCategory) => ({
        venueId, drinkCategory,
        priceGbp: 2.5, source: "community", submittedAt: Date.now(),
      }));
      for (const status of ["loading", "degraded", "ready"] as const) {
        await act(async () => root.render(overview(status, "ready", "no-alcohol", "pub", loggedRows)));
        expect(container.querySelector(".venueDrinkPrices")?.textContent).toContain("£2.50");
        expect(container.querySelector(".venueDrinkPrices")?.textContent).not.toContain(emptyNote);
      }
      for (const kind of ["bar", "food", "restaurant"] as const) {
        loadVenue.mockClear();
        await act(async () => {
          root.render(createElement("div", { key: kind }, overview("loading", "idle", "no-alcohol", kind)));
        });
        expect(loadVenue).toHaveBeenCalledWith(venueId);
        expect(container.querySelector(".venueDrinkPrices")?.textContent)
          .toContain("Loading…");
        expect(container.querySelector(".venueDrinkPrices")?.textContent).not.toContain(emptyNote);
      }
      const mixedRows: CommunityPrice[] = (["beer", "coffee", "soft-drink"] as const).map((drinkCategory, index) => ({
        venueId, drinkCategory, priceGbp: [6.5, 3.25, 2.75][index]!,
        source: "community", submittedAt: Date.now(),
      }));
      for (const [category, noun, price] of [["coffee", "coffee", "£3.25"], ["soft-drink", "soft drink", "£2.75"]] as const) {
        await act(async () => root.render(overview("ready", "ready", "all", "pub", mixedRows, category)));
        const lead = container.querySelector(".venueDrinkPrices .communityPriceRow");
        expect(lead?.textContent).toContain(price);
        expect(lead?.textContent?.toLowerCase()).toContain(noun);
        const sheet = renderToStaticMarkup(createElement(UnverifiedPubSheet, {
          pub: { id: venueId, name: "The Read Arms", lat: 51.52, lng: -0.11, address: "", curatedVenueId: "", kind: "pub" },
          communityPrices: prices("ready", mixedRows), experienceLens: "all", drinkLensCategory: category,
        }));
        expect(sheet).toContain(price);
        expect(sheet).not.toContain("£6.50");
        expect(sheet).not.toContain(category === "coffee" ? "£2.75" : "£3.25");
        await act(async () => root.render(overview("ready", "ready", "all", "pub", [], category)));
        expect(container.querySelector(".venueDrinkPrices")?.textContent).toContain("No matching regular " + noun + " price here yet.");
      }
      await act(async () => root.render(overview("ready", "ready", "food", "pub", mixedRows)));
      expect(container.querySelector(".venueDrinkPrices")).toBeNull();
      await act(async () => root.render(overview("ready", "idle", "all", "bar")));
      expect(container.querySelector(".venueDrinkPrices")?.textContent)
        .toContain("No matching regular beer price here yet.");
    } finally {
      await act(async () => root.unmount());
      await act(async () => sheetRoot.unmount());
      vi.unstubAllGlobals();
    }
  });
});
