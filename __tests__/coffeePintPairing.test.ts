import { describe, expect, it } from "vitest";
import { coffeePintPairings } from "@/lib/coffeePintPairing";
import type { SlimVenue } from "@/lib/venuesSlim";

const cafe = { lat: 51.5264, lng: -0.07 };
const pub = (overrides: Partial<SlimVenue>): SlimVenue => ({
  id: "pub", name: "Pub", lat: 51.5264, lng: -0.064, borough: "Hackney",
  cheapestPrice: 4.1, cheapestPint: "Amstel", priceSource: "listed", priceObservedAt: "2026-07-03", ...overrides,
});

describe("coffee and pint pairings", () => {
  it("uses named recorded pints within the radius and total budget", () => {
    const results = coffeePintPairings(cafe, 400, 810, [
      pub({}), pub({ id: "over", cheapestPrice: 4.11 }),
      pub({ id: "estimate", priceSource: undefined }), pub({ id: "unnamed", cheapestPint: undefined }),
      pub({ id: "far", lng: -0.1 }), pub({ id: "retired", retired: true }),
    ]);
    expect(results.map((result) => result.venue.id)).toEqual(["pub"]);
    expect(results[0]!.totalPence).toBe(810);
    expect(results[0]!.distanceMetres).toBeGreaterThan(400);
    expect(results[0]!.distanceMetres).toBeLessThan(500);
    expect(results[0]!.venue.priceObservedAt).toBe("2026-07-03");
  });
});
