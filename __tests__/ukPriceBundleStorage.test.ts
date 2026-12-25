import { describe, expect, it } from "vitest";
import { parseUkPriceBundleRows } from "@/lib/ukPriceBundle";
import { expandUkPriceBundleRows, packUkPriceBundleRows } from "@/lib/ukPriceBundleStorage";

const listed = {
  venueId: "venue-uk-w100", name: "The Bell", category: "beer", priceGbp: 1.79,
  lane: "site-harvest", standing: "listed", sourceUrl: "https://example.org/bell/menu",
  publisher: "The Bell", observedAt: "2026-12-01", drinkLabel: "Café Ale", servingSize: "Pint",
};
const estimate = {
  venueId: "venue-uk-w101", name: null, category: "beer", priceGbp: 5.2, lane: "estimate",
  standing: "estimate", sourceUrl: null, publisher: null, observedAt: "2026-12-01",
  basis: "Local median", sampleSize: 8,
};

describe("UK price storage", () => {
  it("round-trips key order, repeated rows, nulls, optional fields and exact primitive types", () => {
    const rows = [
      listed, { ...listed, priceGbp: 0, drinkLabel: "0", servingSize: undefined, menuOnly: true },
      estimate, { ...listed, sampleSize: null, basis: null, priceColumn: 1 }, listed,
    ];
    const packed = packUkPriceBundleRows(rows);
    expect(packed.version).toBe(2);
    expect(packed.values.venueId).toEqual(["venue-uk-w100", "venue-uk-w101"]);
    expect(packed.values.sourceUrl).toEqual([listed.sourceUrl, null]);
    const copy = JSON.parse(JSON.stringify(packed));
    expect(JSON.stringify(expandUkPriceBundleRows(copy))).toBe(JSON.stringify(rows));
    expect(packUkPriceBundleRows(JSON.parse(JSON.stringify(rows)))).toEqual(copy);
    expect(expandUkPriceBundleRows(packUkPriceBundleRows([]))).toEqual([]);
  });

  it("refuses a damaged compact file before it can return a partial menu", () => {
    const valid = packUkPriceBundleRows([{ venueId: "one" }, { venueId: "two" }]);
    for (const broken of [
      { ...valid, version: 3 }, { ...valid, layouts: [["__proto__"]] },
      { ...valid, layouts: [["venueId", "venueId"]], rows: [[0, 0, 1]] },
      { ...valid, values: {} }, { ...valid, values: { venueId: [{}] } },
      ...[[0], [0, 0, 1], [2, 0], [0, -1], [0, 2], [0, 0.5], [0, "0"], null]
        .map(codes => ({ ...valid, rows: [[0, 0], codes] })),
    ]) {
      expect(() => expandUkPriceBundleRows(broken)).toThrow(/UK price bundle/);
      expect(() => parseUkPriceBundleRows(broken)).toThrow(/UK price bundle/);
    }
  });
});
