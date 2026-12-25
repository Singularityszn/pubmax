import { describe, expect, it } from "vitest";

import type { PalCard } from "@/lib/palChat";
import { palRecommendationPoints } from "@/lib/palRecommendationMap";

const card = (venueId: string, title = venueId): PalCard => ({
  key: venueId, venueId, title, place: "Soho", note: "", price: null,
  provenance: { kind: "directory", label: "On record" },
});

describe("the recommendation map", () => {
  it("locates the four answer cards in answer order, without adding other pubs", () => {
    const points = palRecommendationPoints(
      [card("a", "First pub"), card("b"), card("c"), card("d")],
      [
        { id: "d", lat: 51.511, lng: -0.132 },
        { id: "a", lat: 51.513, lng: -0.134 },
        { id: "unrelated", lat: 51.499, lng: -0.120 },
        { id: "c", lat: 51.512, lng: -0.133 },
        { id: "b", lat: 51.514, lng: -0.135 },
      ],
    );
    expect(points).toEqual([
      { venueId: "a", name: "First pub", lat: 51.513, lng: -0.134, number: 1 },
      { venueId: "b", name: "b", lat: 51.514, lng: -0.135, number: 2 },
      { venueId: "c", name: "c", lat: 51.512, lng: -0.133, number: 3 },
      { venueId: "d", name: "d", lat: 51.511, lng: -0.132, number: 4 },
    ]);
  });
});
