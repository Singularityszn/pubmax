import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import UkPlaceArrivalBanner from "@/components/map/UkPlaceArrivalBanner";
import MapLoading from "@/app/map/loading";
import { PIN_MIN_ZOOM as UK_BASE_MIN_ZOOM } from "@/components/map/canvas/buildScene";
import { mergeCrawlUrlSearch } from "@/components/map/useCrawlUrl";
import { CITIES } from "@/lib/cities";
import type { UkBasePub } from "@/lib/ukBasePubs";
import {
  parseUkPlaceMapArrival,
  ukPlaceArrivalHasNoPrices,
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
    const banner = (pubs: UkBasePub[]) => renderToStaticMarkup(
      createElement(UkPlaceArrivalBanner, { arrival: sheffield, noPricesNearby: ukPlaceArrivalHasNoPrices(sheffield, pubs) }),
    );
    const unpriced = pub("venue-uk-n1", 53.381, -1.47);
    const priced = pub("venue-uk-n2", 53.383, -1.475, [550, "2026-11-20"]);
    const pricedFarAway = pub("venue-uk-n3", 53.4808, -2.2426, [500, "2026-11-20"]);

    expect(banner([unpriced, pricedFarAway])).toContain("No prices logged here yet");
    expect(banner([unpriced, priced])).not.toContain("No prices logged here yet");
    expect(banner([])).not.toContain("No prices logged here yet");
    expect(banner([unpriced, priced])).toContain("Sheffield pubs are on the map");
    expect(banner([unpriced])).toContain('aria-label="Dismiss Sheffield map note"');
  });

  it("keeps the map note contained with a thumb-sized dismissal", () => {
    const css = readFileSync(
      join(process.cwd(), "components/map/ukPlaceArrivalBanner.css"),
      "utf8",
    );
    expect(css).toMatch(/\.ukPlaceArrival\s*{[^}]*min-width:\s*0/);
    expect(css).toMatch(
      /\.ukPlaceArrivalDismiss\s*{[^}]*min-width:\s*44px[^}]*min-height:\s*44px/,
    );
    expect(css).toMatch(
      /@media \(max-width: 640px\)[\s\S]*?\.ukPlaceArrival\s*{[^}]*right:\s*var\(--mobile-map-corner-lane/,
    );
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
