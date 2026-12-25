import { describe, expect, it } from "vitest";

import { pricedWithinWalk, type NearMeCard, type PricedPoint } from "@/lib/nearMeAnswer";
import {
  onboardingResult,
} from "@/lib/onboardingFlow";

const card = (id: string, price: number): NearMeCard => ({
  id,
  name: `Pub ${id}`,
  borough: "Westminster", lat: 51.5, lng: -0.1,
  cheapestPrice: price,
  distanceKm: 0.3,
  walkMinutes: 4,
});

describe("the result", () => {
  const cards = [card("a", 4.9), card("b", 5.5), card("c", 5.9), card("d", 6.4)];

  it("leads with the cheapest and keeps two more", () => {
    const result = onboardingResult(cards, "six", false, [4.9, 5.5, 5.9, 6.4, 8]);
    expect(result.best?.id).toBe("a");
    expect(result.others.map((other) => other.id)).toEqual(["b", "c"]);
  });

  it("counts the whole walk against the budget, not just the cards on screen", () => {
    const prices = [4.9, 5.5, 5.9, 6.4, 5.1, 5.2, 5.3, 7.9];
    expect(onboardingResult(cards, "six", false, prices).withinBudget).toBe(6);
    expect(onboardingResult(cards, "five", false, prices).withinBudget).toBe(1);
  });

  it("counts a price exactly at the ceiling as inside it", () => {
    expect(onboardingResult(cards, "six", false, [6, 6.01]).withinBudget).toBe(1);
  });

  it("makes no count when there is no limit or nothing answered", () => {
    expect(onboardingResult(cards, "any", false, [4.9]).withinBudget).toBeNull();
    expect(onboardingResult(cards, null, false, [4.9]).withinBudget).toBeNull();
    const empty = onboardingResult([], "six", false, []);
    expect(empty.best).toBeNull();
    expect(empty.others).toEqual([]);
  });
});

describe("pricedWithinWalk", () => {
  const at = (lat: number, lng: number, price: number | null, extra: Partial<PricedPoint> = {}): PricedPoint => ({
    id: `${lat}-${lng}`,
    name: "Pub",
    lat,
    lng,
    cheapestPrice: price,
    priceSource: "Pub menu",
    priceObservedAt: "2026-01-01",
    borough: "Westminster",
    ...extra,
  });

  it("keeps priced pubs inside the ring and drops the far and the unpriced", () => {
    const here = { lat: 51.5136, lng: -0.1365 };
    const prices = pricedWithinWalk(here.lat, here.lng, [
      at(51.514, -0.137, 5),
      at(51.5136, -0.1365, 6.2),
      at(51.55, -0.1365, 4), // about 4 km away
      at(51.5137, -0.1366, null),
    ]);
    expect(prices.sort()).toEqual([5, 6.2]);
  });
});
