import { describe, expect, it } from "vitest";

import { CITIES, listEnabledCities } from "@/lib/cities";
import { buildCityChooserSearchResults } from "@/lib/cityChooserSearch";
import {
  normaliseUkPlaceQuery,
  type UkPlace,
} from "@/lib/ukPlaceSearch";

const place = (row: Omit<UkPlace, "search">): UkPlace => ({
  ...row,
  search: normaliseUkPlaceQuery(row.name),
});

describe("city chooser search model", () => {
  it("promises a place inside a curated city only what that city actually ships", () => {
    // London has both. Manchester has reviewed crawls and no collected prices.
    // A map-only pack promises neither, because a tap through to nothing is a
    // broken destination rather than a welcome.
    const inside = (name: string, cityId: keyof typeof CITIES): UkPlace => {
      const [lng, lat] = CITIES[cityId].mapView.center;
      return place({ name, lat, lng, kind: "suburb", context: "X" });
    };
    const description = (name: string, cityId: keyof typeof CITIES) => {
      const [result] = buildCityChooserSearchResults(name, listEnabledCities(), [
        inside(name, cityId),
      ]);
      return result?.kind === "curated" ? result.description : "";
    };

    expect(description("Camden", "london")).toBe(
      "On the London map, with prices and crawls.",
    );
    expect(description("Didsbury", "manchester")).toBe(
      "On the Manchester map, with crawls.",
    );
    expect(description("West Shore", "llandudno")).toBe(
      "On the Llandudno map.",
    );
    expect(description("Bathwick", "bath")).toBe("On the Bath map.");
  });
});
