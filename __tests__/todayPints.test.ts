import { describe, expect, it } from "vitest";

import {
  buildTodayPintsForPatch,
} from "@/app/today/todayPints";
import { NIGHT_PATCHES } from "@/lib/nightPatches";
import type { Venue } from "@/lib/venues";

const SOHO = NIGHT_PATCHES.find((p) => p.id === "soho")!;

// Minimal Venue factory - only the fields the area models read matter.
// Placed at the Soho patch heart by default so the
// venue sits inside the Piccadilly & Soho night area.
function venue(overrides: Partial<Venue> & { id: string }): Venue {
  return {
    name: `Pub ${overrides.id}`,
    latitude: SOHO.lat,
    longitude: SOHO.lng,
    cheapestPrice: null,
    latestContributorPrice: null,
    prices: [],
    priceSource: "Fixture publisher",
    priceObservedAt: "2026-01-01",
    ...overrides,
  } as Venue;
}

describe("buildTodayPintsForPatch — the area's cheapest priced pints", () => {
  it("returns the cheapest priced pints, cheapest first, named for the real area", () => {
    const venues = [
      venue({ id: "a", cheapestPrice: 5.5 }),
      venue({ id: "b", cheapestPrice: 4.8 }),
      venue({ id: "c", cheapestPrice: 3.9 }),
    ];
    const mod = buildTodayPintsForPatch(SOHO, venues);
    expect(mod).not.toBeNull();
    expect(mod?.patchId).toBe("soho");
    expect(mod?.areaName).toBe("Piccadilly & Soho");
    expect(mod?.rows.map((r) => r.id)).toEqual(["c", "b", "a"]);
    expect(mod?.rows[0]).toMatchObject({
      price: 3.9,
      priceLabel: "£3.90",
      mapHref: "/map?sel=c",
    });
  });

  it("prefers a contributor drop over the baseline price", () => {
    const venues = [
      venue({ id: "dropped", cheapestPrice: 9.0, latestContributorPrice: 3.1, latestContributorAt: "2026-10-01T12:00:00.000Z" }),
    ];
    const mod = buildTodayPintsForPatch(SOHO, venues);
    expect(mod?.rows[0]).toMatchObject({ price: 3.1, priceLabel: "£3.10", observedAt: "2026-10-01T12:00:00.000Z" });
  });

  it("keeps the contributor date when a baseline row has the same amount", () => {
    const selected = venue({
      id: "tied",
      cheapestPrice: 3.1,
      latestContributorPrice: 3.1,
      latestContributorAt: "2026-10-01T12:00:00.000Z",
      prices: [{ price_gbp: 3.1, pint_name: "Lager", pub_url: "https://example.com/menu", scraped_at_values: "2026-01-01" }] as Venue["prices"],
    });
    expect(buildTodayPintsForPatch(SOHO, [selected])?.rows[0]?.observedAt).toBe("2026-10-01T12:00:00.000Z");
  });

  it("keeps an undated contributor price without borrowing a baseline date", () => {
    const selected = venue({ id: "undated", cheapestPrice: 5, latestContributorPrice: 3.1 });
    expect(buildTodayPintsForPatch(SOHO, [selected])?.rows).toEqual([
      expect.objectContaining({ id: "undated", price: 3.1, priceLabel: "£3.10", observedAt: null }),
    ]);
  });
});
