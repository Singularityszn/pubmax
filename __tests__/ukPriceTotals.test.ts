import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/ukPriceBundle.server", () => ({ ukPriceBundleRowsByVenue: vi.fn() }));

import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { ukPriceBundleRowsByVenue } from "@/lib/ukPriceBundle.server";
import { countUkPrices } from "@/lib/ukPriceTotals.server";

function row(category: string, drinkLabel: string, servingSize: string | null, more: Partial<UkPriceBundleRow> = {}): UkPriceBundleRow {
  return {
    venueId: "venue-uk-1", name: "Fixture Arms", category, drinkLabel, servingSize, priceGbp: 5, lane: "site-harvest",
    standing: "listed", sourceUrl: "https://fixture.example/menu", publisher: "Fixture Arms", observedAt: "2026-12-01", ...more,
  } as UkPriceBundleRow;
}

function hold(status: "ready" | "unavailable", rows: UkPriceBundleRow[]) {
  vi.mocked(ukPriceBundleRowsByVenue).mockResolvedValueOnce({ status, byVenue: new Map([["venue-uk-1", rows]]) });
}

describe("how many prices we list", () => {
  it("counts a pint only for beer, cider and alcohol-free beer served as a pint", async () => {
    hold("ready", [
      row("beer", "Guinness", "pint"),
      row("other", "Thatchers Gold", "pint"),
      row("other", "Magners Original", "Draught"),
      row("alcohol-free", "Lucky Saint", "pint"),
      row("beer", "Guinness", "half"),
      row("beer", "Peroni", "330ml"),
      row("other", "Thatchers Gold", "half"),
      row("other", "CARLSBERG SHANDY", "pint"),
      row("other", "Baileys", "pint"),
      row("soft-drink", "Lemonade", "pint"),
      row("wine", "Merlot", "175ml"),
      row("beer", "Pale Ale", "pint", { standing: "estimate", lane: "estimate", sourceUrl: null }),
    ]);
    await expect(countUkPrices()).resolves.toEqual({ pints: 4, otherDrinks: 7 });
  });

  it("refuses a short count when the prices could not be read", async () => {
    hold("unavailable", []);
    await expect(countUkPrices()).rejects.toThrow("incomplete");
  });
});
