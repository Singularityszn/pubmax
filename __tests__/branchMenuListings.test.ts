import { describe, expect, it } from "vitest";
import { branchMenuRows } from "@/lib/harvest/branchMenuListings";
import { directoryMenuIndex } from "@/lib/harvest/directoryListings";
import { listingBundleDrinkFields } from "@/lib/bundleDrinkFields";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";

const id = "spooners-uk";
const product = { drinkLabel: "Guinness", category: "beer", servingSize: "Pint" };
const branch = {
  venueRef: 3, venueId: "venue-1dyrfr0", venueName: "The Rochester Castle",
  publisherName: "The Rochester Castle", postcode: "N16 0NY",
  observedAt: "2026-11-19T22:08:25.643+00:00", prices: [0, 380],
};
const pack = {
  sourceId: id, source: "Spooners", currency: "GBP", readAt: "2026-12-19T12:26:02.375Z",
  sourceUrl: "https://chneau.github.io/spooners/data.json", sourceSha256: "a".repeat(64),
  products: [product], branches: [branch],
};

describe("reviewed branch menus", () => {
  it("binds a price in pence to the original outlet and snapshot", () => {
    const [fact] = branchMenuRows(pack, id);
    expect(fact).toMatchObject({
      ...product, venueId: branch.venueId, observedAt: branch.observedAt, priceGbp: 3.8,
      sourceUrl: "https://chneau.github.io/spooners/?venue=3",
    });
    const row: UkPriceBundleRow = {
      ...fact!, name: branch.venueName, publisher: pack.source, standing: "listed", lane: "listing-site",
      basis: null, sampleSize: null, ...listingBundleDrinkFields(product, product.category),
    };
    const review = directoryMenuIndex([], [pack]);
    expect(review.has(row.venueId)).toBe(true);
    expect(review.matches(row)).toBe(true);
    for (const mutation of [
      { priceGbp: 1.9 }, { servingSize: "Half pint" }, { drinkLabel: "Other" },
      { observedAt: pack.readAt }, { sourceUrl: "https://chneau.github.io/spooners/?venue=5" },
      { venueId: "another" }, { publisher: "Guinness Index" }, { drinkSubtype: "beer-lager" },
    ]) expect(review.matches({ ...row, ...mutation })).toBe(false);
  });

  it("rejects foreign, mismatched and malformed price packs", () => {
    for (const mutation of [
      { currency: "EUR" }, { source: "Other" }, { sourceId: "guinness-index-uk" },
      { sourceUrl: "https://chneau.github.io/other/data.json" }, { sourceSha256: "x" },
      { readAt: "2026-10-01" }, { readAt: "invalid" },
      { branches: [branch, branch] }, { products: [{ ...product, servingSize: "" }] },
    ]) expect(() => branchMenuRows({ ...pack, ...mutation }, id)).toThrow();
    for (const mutation of [
      { prices: [0] }, { prices: [0, 300, 0, 600] }, { prices: [1, 200] }, { prices: [0, 0] },
      { prices: [0, 12.3] }, { venueRef: 0 }, { postcode: "" }, { observedAt: pack.readAt + "bad" },
    ]) expect(() => branchMenuRows({ ...pack, branches: [{ ...branch, ...mutation }] }, id)).toThrow();
  });

  it("limits the Guinness Index to a dated full Guinness pint at each branch", () => {
    const index = {
      ...pack, sourceId: "guinness-index-uk", source: "Guinness Index",
      sourceUrl: "https://spoons.jackburgess.co.uk/assets/index-Hn3m0HjX.js",
    };
    expect(branchMenuRows(index, index.sourceId)[0]?.sourceUrl).toBe("https://spoons.jackburgess.co.uk/");
    for (const change of [{ category: "shot" }, { drinkLabel: "Other" }, { servingSize: "Bottle" }]) {
      expect(() => branchMenuRows({ ...index, products: [{ ...product, ...change }] }, index.sourceId)).toThrow();
    }
  });
});
