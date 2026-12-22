import { describe, expect, it } from "vitest";
import { buildMapSearchSuggestions, LOCALITY_FLY_ZOOM } from "@/lib/mapSearchSuggest";
import { stations as londonStations } from "@/lib/stationPageStations";
import { stationQuery } from "@/lib/stationSearch";
import type { UkPlace } from "@/lib/ukPlaceSearch";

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
    const station = result.areas[0];
    expect(station?.name).toBe("Clapham Junction station");
    expect(result.exactArea).toBe(true);
    expect(station?.kind).toBe("locality");
    expect(station?.slug).toBe("station:clapham-junction");
    expect(station?.contextLabel).toBe("Station · Zone 2");
    expect(station?.center).toEqual([-0.1703, 51.4642]);
    expect(station?.flyZoom).toBe(LOCALITY_FLY_ZOOM);
    expect(station?.coverage).toBeNull();
    expect(result.hasResults).toBe(true);
  });

  it.each([
    ["cheap pints near King's Cross", "kings-cross-st-pancras"],
    ["pubs near Battersea Power Station", "battersea-power-station"],
    ["St Pancras station", "kings-cross-st-pancras"],
    ["pubs near Liverpool Street station", "liverpool-street"],
    ["bars by Elephant & Castle", "elephant-and-castle"],
    ["St Pauls", "st-pauls"],
    ["St James’s Park tube station", "st-jamess-park"],
  ])("offers the station guide for %s", (query, slug) => {
    const result = buildMapSearchSuggestions({
      cityId: "london", query, venues: [], stations: londonStations,
      userLocation: null, mapCenter: CENTRE,
    });
    expect(result.areas.find(area => area.stationGuide)?.stationGuide?.slug).toBe(slug);
  });

  it("recognises a nearby search without redirecting named places or partial station matches", () => {
    expect(stationQuery("Cheap pints near me?").nearby).toBe(true);
    expect(stationQuery("pubs near Metropolitan").nearby).toBe(false);
    for (const query of ["pubs near me", "!!!", "Hammersmith"]) {
      const result = buildMapSearchSuggestions({
        cityId: "london", query, venues: [], stations: londonStations,
        userLocation: null, mapCenter: CENTRE,
      });
      expect(result.areas.some(area => area.stationGuide)).toBe(false);
    }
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

it("outside London, the nearby place named exactly what was typed is an area, and a far one is not", () => {
  const place = (name: string, lat: number, lng: number): UkPlace => ({ name, lat, lng, kind: "suburb", context: "", search: name.toLowerCase() });
  const search = (query: string) => buildMapSearchSuggestions({
    cityId: "manchester", query, venues: [], localities: [], userLocation: null, mapCenter: [-2.2426, 53.4808],
    places: [place("Clifton", 51.45656, -2.61328), place("Clifton", 53.5258, -2.33721), place("Headingley", 53.82096, -1.57881), place("Manchester", 53.4808, -2.2426)],
  });
  expect(search("Clifton").areas[0]?.center).toEqual([-2.33721, 53.5258]);
  expect(search("Clifton").exactArea).toBe(true);
  expect(search("Clifton").places.map((row) => row.center)).toEqual([[-2.61328, 51.45656]]);
  expect(search("Manchester").areas.some((area) => area.name === "Manchester")).toBe(false);
  const onBristolMap = buildMapSearchSuggestions({
    cityId: "bristol", query: "Bath", venues: [], localities: [], userLocation: null, mapCenter: [-2.5879, 51.4545],
    places: [place("Bath", 51.37667, -2.36)],
  });
  expect([onBristolMap.areas[0]?.name, onBristolMap.places]).toEqual(["Bath", []]);
  expect(search("Headingley").exactArea).toBe(false);
  expect(search("Headingley").places[0]?.name).toBe("Headingley");
});
