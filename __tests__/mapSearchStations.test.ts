import { describe, expect, it } from "vitest";
import { buildMapSearchSuggestions } from "@/lib/mapSearchSuggest";
import { stations as londonStations } from "@/lib/stationPageStations";
import { stationQuery } from "@/lib/stationSearch";
import type { UkPlace } from "@/lib/ukPlaceSearch";

const CENTRE: [number, number] = [-0.1276, 51.5072];

describe("station suggestions", () => {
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
});

it("outside London, the nearby place named exactly what was typed is an area, and a far one is not", () => {
  const place = (name: string, lat: number, lng: number): UkPlace => ({ name, lat, lng, kind: "suburb", context: "", search: name.toLowerCase() });
  const search = (query: string) => buildMapSearchSuggestions({
    cityId: "manchester", query, venues: [], localities: [], userLocation: null, mapCenter: [-2.2426, 53.4808],
    places: [place("Clifton", 51.45656, -2.61328), place("Clifton", 53.5258, -2.33721), place("Headingley", 53.82096, -1.57881), place("Manchester", 53.4808, -2.2426), place("Liverpool", 53.5, -2.4)],
  });
  expect(search("Clifton").areas[0]?.center).toEqual([-2.33721, 53.5258]);
  expect(search("Clifton").exactArea).toBe(true);
  expect(search("Clifton").places.map((row) => row.center)).toEqual([[-2.61328, 51.45656]]);
  for (const city of ["Manchester", "Liverpool"]) expect(search(city).areas.some((area) => area.name === city)).toBe(false);
  expect(search("Headingley").exactArea).toBe(false);
  expect(search("Headingley").places[0]?.name).toBe("Headingley");
});
