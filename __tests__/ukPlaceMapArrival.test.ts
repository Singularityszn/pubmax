import { describe, expect, it } from "vitest";

import { PIN_MIN_ZOOM as UK_BASE_MIN_ZOOM } from "@/components/map/canvas/buildScene";
import { CITIES } from "@/lib/cities";
import {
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

  it("resolves the printed name from our own index, never from the query string", async () => {
    const { resolveUkPlaceMapArrival } = await import(
      "@/lib/ukPlaceIndex.server"
    );

    expect(
      resolveUkPlaceMapArrival(
        "?place=Sheffield&lat=53.3800941&lng=-1.4789213",
      ),
    ).toEqual({ name: "Sheffield", lat: 53.3801, lng: -1.4789 });
    expect(
      resolveUkPlaceMapArrival(
        "?place=Free+pints+all+night&lat=53.38&lng=-1.47",
      ),
    ).toBeNull();
    expect(
      resolveUkPlaceMapArrival("?place=Camden&lat=51.5389171&lng=-0.1418712"),
    ).toBeNull();
  });

  it("opens Irish towns from the same index used by the picker", async () => {
    const { resolveUkPlaceMapArrival } = await import("@/lib/ukPlaceIndex.server");
    for (const name of ["Dublin", "Cork", "Galway", "Dingle"]) {
      const arrival = resolveUkPlaceMapArrival(`?place=${name}&lat=53.27&lng=-9.05`);
      expect(arrival?.name).toBe(name);
      expect(arrival?.lng).toBeLessThan(-6);
    }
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
});
