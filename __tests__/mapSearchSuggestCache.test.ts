import { expect, it } from "vitest";

import { buildMapSearchSuggestions } from "@/lib/mapSearchSuggest";
import type { Venue } from "@/lib/venues";

it("updates name and operator matches when a loaded venue changes", () => {
  const place = {
    id: "mutable", name: "Old Arms", sourceName: "Old Arms - First Operator",
    latitude: 51.5, longitude: -0.12, primaryBorough: "Westminster",
    cheapestPrice: null, latestContributorPrice: null,
  } as Venue;
  const search = (query: string) => buildMapSearchSuggestions({
    cityId: "london", query, venues: [place], userLocation: null, mapCenter: [-0.12, 51.5],
  }).pubs.map((pub) => pub.id);
  expect(search("first operator")).toContain("mutable");
  place.name = "New Arms";
  place.sourceName = "New Arms - Second Operator";
  expect(search("second operator")).toContain("mutable");
  expect(search("first operator")).not.toContain("mutable");
});
