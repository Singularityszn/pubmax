
import { describe, expect, it } from "vitest";

import {
  normaliseUkPlaceQuery,
  searchUkPlaces,
  type UkPlace,
} from "@/lib/ukPlaceSearch";

const place = (row: Omit<UkPlace, "search">): UkPlace => ({
  ...row,
  search: normaliseUkPlaceQuery(row.name),
});

const PLACES: UkPlace[] = [
  place({ name: "Sheffield", lat: 53.381, lng: -1.47, kind: "city", context: "S" }),
  place({ name: "Kelham Island", lat: 53.383, lng: -1.472, kind: "suburb", context: "S" }),
  place({ name: "Bathford", lat: 51.4, lng: -2.3, kind: "village", context: "BA" }),
  place({ name: "Newton", lat: 52.1, lng: -1.1, kind: "village", context: "CV" }),
  place({ name: "Newton", lat: 56.4, lng: -5.4, kind: "village", context: "PA" }),
];

describe("searchUkPlaces", () => {
  it("ranks exact matches before prefixes and substrings", () => {
    const results = searchUkPlaces("Sheffield", [
      ...PLACES,
      place({ name: "Sheffield Park", lat: 50.99, lng: 0.01, kind: "village", context: "TN" }),
      place({ name: "Upper Sheffield", lat: 51.2, lng: -1.5, kind: "village", context: "RG" }),
    ]);

    expect(results.map((place) => place.name)).toEqual([
      "Sheffield",
      "Sheffield Park",
      "Upper Sheffield",
    ]);
  });

  it("matches place word prefixes without moving Hatton to Long Whatton", () => {
    const places = [
      place({ name: "Long Whatton", lat: 52.8, lng: -1.29, kind: "village", context: "LE" }),
      place({ name: "Hatton", lat: 51.46, lng: -0.41, kind: "village", context: "TW" }),
      place({ name: "Hatton Cross", lat: 51.46, lng: -0.42, kind: "suburb", context: "TW" }),
      place({ name: "New Hatton", lat: 52.7, lng: -1.2, kind: "village", context: "LE" }),
    ];

    expect(searchUkPlaces("Hatton", places).map((place) => place.name)).toEqual([
      "Hatton",
      "Hatton Cross",
      "New Hatton",
    ]);
    expect(searchUkPlaces("Whatton", places).map((place) => place.name)).toEqual(["Long Whatton"]);
  });

  it("keeps same-named places separate for honest navigation", () => {
    expect(searchUkPlaces("Newton", PLACES)).toEqual([PLACES[3], PLACES[4]]);
  });
});
