import { describe, expect, it } from "vitest";
import { buildMapSearchSuggestions, LOCALITY_FLY_ZOOM } from "@/lib/mapSearchSuggest";

const CENTRE: [number, number] = [-0.1276, 51.5072];

describe("station suggestions", () => {
  const stations = [
    { name: "Clapham Junction", lat: 51.4642, lng: -0.1703, zone: 2 },
    { name: "Camden Town", lat: 51.5392, lng: -0.1426, zone: 2 },
  ];

  it.each(["Clapham Junction", "Clapham Junction station"])("finds %s with its zone and fly target", (query) => {
    const result = buildMapSearchSuggestions({
      cityId: "london", query, venues: [], stations,
      userLocation: null, mapCenter: CENTRE,
    });
    const station = result.areas.find((area) => area.name === "Clapham Junction station");
    expect(station).toBeDefined();
    expect(result.exactArea).toBe(true);
    expect(station?.kind).toBe("locality");
    expect(station?.slug).toBe("station:clapham-junction");
    expect(station?.contextLabel).toBe("Station · Zone 2");
    expect(station?.center).toEqual([-0.1703, 51.4642]);
    expect(station?.flyZoom).toBe(LOCALITY_FLY_ZOOM);
    expect(station?.coverage).toBeNull();
    expect(result.hasResults).toBe(true);
  });

  it.each(["", "station"])("keeps stations out of generic prompts (%s) and other cities", (query) => {
    const empty = buildMapSearchSuggestions({
      cityId: "london", query, venues: [], stations,
      userLocation: null, mapCenter: CENTRE,
    });
    expect(empty.areas.some((area) => area.slug.startsWith("station:"))).toBe(false);
    const elsewhere = buildMapSearchSuggestions({
      cityId: "manchester", query: "Camden Town", venues: [], stations,
      userLocation: null, mapCenter: CENTRE,
    });
    expect(elsewhere.areas.some((area) => area.slug.startsWith("station:"))).toBe(false);
  });
});
