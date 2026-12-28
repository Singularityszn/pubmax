import { describe, expect, it, vi } from "vitest";

import { readUkPriceTotals } from "@/lib/ukPriceTotals.server";

const counts = vi.hoisted(() => ({ rows: 10, venues: 6, byStanding: { listed: 7, estimate: 3 } }));
vi.mock("@/public/data/uk_prices/manifest.json", () => ({ counts }));

describe("UK price coverage", () => {
  it("keeps estimates separate and counts venues across both groups", () => {
    expect(readUkPriceTotals()).toEqual({ listed: 7, estimates: 3, venues: 6 });
  });

  it("omits the summary when the price counts do not add up", () => {
    counts.rows = 11;
    try {
      expect(readUkPriceTotals()).toBeNull();
    } finally {
      counts.rows = 10;
    }
  });
});
