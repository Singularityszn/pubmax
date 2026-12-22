import { crc32 } from "node:zlib";

import { describe, expect, it } from "vitest";

import { bundleRowsByVenue, parseUkPriceBundleRows } from "@/lib/ukPriceBundle";
import { packUkPriceBundleRows } from "@/lib/ukPriceBundleStorage";
import { encodeUkPriceIndex, UkPriceIndex } from "@/lib/ukPriceIndex";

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
// More than 127 prices, so some codes need two bytes. A pub's rows are not all together.
const many = Array.from({ length: 300 }, (_, i) => ({ ...listed, venueId: `venue-uk-w${i % 7}`, priceGbp: 3 + i / 100 }));
const raw = packUkPriceBundleRows([
  listed, estimate, ...many, { ...listed, drinkLabel: "Porter" },
  { ...listed, venueId: "venue-uk-refused", sourceUrl: null },
]);

describe("the UK price index", () => {
  const file = encodeUkPriceIndex(raw, "0".repeat(64));

  it("answers every venue as the bundle does, in the same order", () => {
    const bundle = bundleRowsByVenue(parseUkPriceBundleRows(raw));
    const index = new UkPriceIndex(file);
    expect(JSON.stringify([...index])).toBe(JSON.stringify([...bundle]));
    expect(index.size).toBe(bundle.size);
    expect(index.get("venue-uk-w101")).toEqual(bundle.get("venue-uk-w101"));
    expect(index.get("venue-uk-refused")).toBeUndefined();
  });

  it("refuses a file that is cut short or damaged", () => {
    expect(() => new UkPriceIndex(file.subarray(0, file.length - 1))).toThrow();
    const damaged = Buffer.from(file).fill(0, file.length - 200, file.length - 4);
    expect(() => new UkPriceIndex(damaged)).toThrow("Damaged");
  });

  it("never answers with another pub's rows, even when the checksum passes", () => {
    const damaged = Buffer.from(file).fill(0, file.length - 200, file.length - 4);
    damaged.writeUInt32LE(crc32(damaged.subarray(0, -4)), damaged.length - 4);
    const index = new UkPriceIndex(damaged);
    expect(() => [...index]).toThrow(/another pub|past their range/);
  });
});
