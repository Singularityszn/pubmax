import { describe, expect, it } from "vitest";
import { priceDatasetErrors } from "../scripts/lib/priceDatasetValidation.mjs";

describe("published price validation", () => {
  const valid = { app_price_id: "fake-id", price_gbp: 5, pub_url: "https://example.org/menu", scraped_at_values: "2026-10-01T12:00:00Z" };

  it("accepts a positive price with its own source and read date", () => {
    expect(priceDatasetErrors([valid])).toEqual([]);
  });

  it("rejects invalid prices, missing evidence and duplicate price IDs", () => {
    const errors = priceDatasetErrors([
      { ...valid, price_gbp: 0 },
      { ...valid, price_gbp: -1 },
      { ...valid, app_price_id: "fake-other", pub_url: "", scraped_at_values: "" },
    ]);
    expect(errors.filter((error: string) => error.includes("positive"))).toHaveLength(2);
    expect(errors.some((error: string) => error.includes("duplicate"))).toBe(true);
    expect(errors.some((error: string) => error.includes("source URL"))).toBe(true);
    expect(errors.some((error: string) => error.includes("read date"))).toBe(true);
  });

  it("keeps unpriced venue rows without inventing evidence", () => {
    expect(priceDatasetErrors([{ app_price_id: "fake-unpriced", price_gbp: null }])).toEqual([]);
  });
});
