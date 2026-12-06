// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import UkPlaceArrivalBanner from "@/components/map/UkPlaceArrivalBanner";

vi.mock("@/lib/ukBasePubs", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/ukBasePubs")>(),
  createUkBaseLoader: () => ({ pubsForBounds: async () => ({ status: "ready", pubs: [{ id: "pub", name: "Pub", lat: 53.381, lng: -1.47 }] }) }),
}));

import MapLoading from "@/app/map/loading";
import { PIN_MIN_ZOOM as UK_BASE_MIN_ZOOM } from "@/components/map/canvas/buildScene";
import { mergeCrawlUrlSearch } from "@/components/map/useCrawlUrl";
import { CITIES } from "@/lib/cities";
import type { UkBasePub } from "@/lib/ukBasePubs";
import {
  ukPlaceArrivalHasNoPrices,
  parseUkPlaceMapArrival,
  ukPlaceMapView,
} from "@/lib/ukPlaceSearch";

describe("UK place map arrival", () => {
  it("validates an uncovered UK place deep link", () => {
    expect(
      parseUkPlaceMapArrival(
        "?place=Sheffield&lat=53.3800941&lng=-1.4789213",
      ),
    ).toEqual({
      name: "Sheffield",
      lat: 53.3800941,
      lng: -1.4789213,
    });
  });

  it("refuses partial, malformed, or out-of-UK coordinates", () => {
    expect(parseUkPlaceMapArrival("?place=Sheffield&lat=53.38")).toBeNull();
    expect(
      parseUkPlaceMapArrival("?place=Sheffield&lat=nope&lng=-1.47"),
    ).toBeNull();
    expect(
      parseUkPlaceMapArrival("?place=Paris&lat=48.8566&lng=2.3522"),
    ).toBeNull();
    expect(
      parseUkPlaceMapArrival("?place=%00bad&lat=53.38&lng=-1.47"),
    ).toBeNull();
    expect(
      parseUkPlaceMapArrival("?place=Hythe%3BWest+Hythe&lat=51.07&lng=1.08"),
    ).toBeNull();
  });

  it("refuses a point inside a curated city, which is that city", () => {
    expect(
      parseUkPlaceMapArrival("?place=Camden&lat=51.5389171&lng=-0.1418712"),
    ).toBeNull();
    expect(
      parseUkPlaceMapArrival("?place=Didsbury&lat=53.4181794&lng=-2.23144"),
    ).toBeNull();
    // Headingley is inside Leeds, which is curated now, so the near-miss case
    // is a place that no curated city box holds.
    expect(
      parseUkPlaceMapArrival("?place=Headingley&lat=53.8209584&lng=-1.5788089"),
    ).toBeNull();
    expect(
      parseUkPlaceMapArrival("?place=Sheffield&lat=53.3800941&lng=-1.4789213"),
    ).not.toBeNull();
  });

  it("resolves the printed name from our own index, never from the query string", async () => {
    const { resolveUkPlaceMapArrival } = await import(
      "@/lib/ukPlaceIndex.server"
    );

    expect(
      resolveUkPlaceMapArrival(
        "?place=Sheffield&lat=53.3800941&lng=-1.4789213",
      ),
    ).toEqual({ name: "Sheffield", lat: 53.3800941, lng: -1.4789213 });
    expect(
      resolveUkPlaceMapArrival(
        "?place=Free+pints+all+night&lat=53.38&lng=-1.47",
      ),
    ).toBeNull();
    expect(
      resolveUkPlaceMapArrival("?place=Camden&lat=51.5389171&lng=-0.1418712"),
    ).toBeNull();
  });

  it("opens beyond the base-pub streaming gate with city camera attitude", () => {
    const arrival = {
      name: "Sheffield",
      lat: 53.3800941,
      lng: -1.4789213,
    };
    const view = ukPlaceMapView(arrival, CITIES.london.mapView);

    expect(view.center).toEqual([-1.4789213, 53.3800941]);
    expect(view.zoom).toBeGreaterThanOrEqual(UK_BASE_MIN_ZOOM);
    expect(view.pitch).toBe(CITIES.london.mapView.pitch);
    expect(view.bearing).toBe(CITIES.london.mapView.bearing);
  });

  it("says a place has no prices only once its nearby pubs are loaded and none is priced", () => {
    const sheffield = { name: "Sheffield", lat: 53.3800941, lng: -1.4789213 };
    const pub = (id: string, lat: number, lng: number, listedPint?: UkBasePub["listedPint"]): UkBasePub => ({
      id, name: id, address: "", lat, lng, curatedVenueId: "", kind: "pub", ...(listedPint ? { listedPint } : {}),
    });
    const read = (ids: string[]) => new Map(ids.map((id) => [id, "ready" as const]));
    const noPrices = (pubs: UkBasePub[], ids = new Set<string>()) =>
      ukPlaceArrivalHasNoPrices(sheffield, pubs, ids, read(pubs.map((p) => p.id)));
    const unpriced = pub("venue-uk-n1", 53.381, -1.47);
    const priced = pub("venue-uk-n2", 53.383, -1.475, [550, "2026-11-20"]);
    const pricedFarAway = pub("venue-uk-n3", 53.4808, -2.2426, [500, "2026-11-20"]);

    expect(noPrices([unpriced, pricedFarAway])).toBe(true);
    expect(noPrices([unpriced, priced])).toBe(false);
    expect(noPrices([])).toBe(false);
    expect(noPrices([unpriced], new Set([unpriced.id]))).toBe(false);
    expect(noPrices([unpriced], new Set([pricedFarAway.id]))).toBe(true);
  });

  it("does not say a place has no prices while a nearby pub's community prices are unknown", () => {
    const sheffield = { name: "Sheffield", lat: 53.3800941, lng: -1.4789213 };
    const pub = (id: string, curatedVenueId = ""): UkBasePub => ({
      id, name: id, address: "", lat: 53.381, lng: -1.47, curatedVenueId, kind: "pub",
    });
    const a = pub("venue-uk-n1");
    const b = pub("venue-uk-n2", "venue-curated-two");

    expect(ukPlaceArrivalHasNoPrices(sheffield, [a, b], new Set(), new Map())).toBe(false);
    expect(ukPlaceArrivalHasNoPrices(sheffield, [a, b], new Set(), new Map([[a.id, "ready"]]))).toBe(false);
    expect(ukPlaceArrivalHasNoPrices(sheffield, [a, b], new Set(), new Map([[a.id, "ready"], [b.id, "loading"]]))).toBe(false);
    expect(ukPlaceArrivalHasNoPrices(sheffield, [a, b], new Set(), new Map([[a.id, "ready"], [b.id, "degraded"]]))).toBe(false);
    expect(ukPlaceArrivalHasNoPrices(sheffield, [a, b], new Set(), new Map([[a.id, "ready"], [b.curatedVenueId, "ready"]]))).toBe(true);
  });

  it("hides the no-prices claim for incomplete Pint Drop history", async () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    const props = {
      arrival: { name: "Sheffield", lat: 53.3800941, lng: -1.4789213 },
      drops: new Map([["distant", Array.from({ length: 500 }, () => ({ priceGbp: 5 }))]]) as never,
      prices: new Map(), priceReads: new Map([["pub", "ready" as const]]), venues: [], dropsComplete: false,
    };
    await act(async () => { root.render(createElement(UkPlaceArrivalBanner, props)); });
    expect(container.textContent).not.toContain("No prices logged here yet");
    await act(async () => { root.render(createElement(UkPlaceArrivalBanner, { ...props, drops: new Map(), dropsComplete: true })); });
    expect(container.textContent).toContain("No prices logged here yet");
    await act(async () => { root.unmount(); });
  });

  it("keeps place coordinates through map URL synchronisation", () => {
    expect(
      mergeCrawlUrlSearch(
        "mode=build",
        "?place=Sheffield&lat=53.3800941&lng=-1.4789213",
      ),
    ).toBe(
      "mode=build&place=Sheffield&lat=53.3800941&lng=-1.4789213",
    );
  });

  it("keeps route-level loading copy neutral before place query is available", () => {
    const loading = renderToStaticMarkup(createElement(MapLoading));

    expect(loading).toContain("Loading pubs…");
    expect(loading).not.toContain("London");
  });
});
