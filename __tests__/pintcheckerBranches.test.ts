import { describe, expect, it } from "vitest";
import { isBranchBeerMenu, isWetherspoonPricePage } from "@/lib/branchPriceSource";
import { listingBundleDrinkFields } from "@/lib/bundleDrinkFields";
import { branchMenuRows } from "@/lib/harvest/branchMenuListings";
import { directoryMenuIndex } from "@/lib/harvest/directoryListings";
import { authoritativeBundleRows, bundleRowSupersedes, isValidUkPriceBundleRow, type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { addListingSiteRows } from "../scripts/build_uk_price_bundle.mjs";
import { beerBoardServings, ownReadingDays } from "../scripts/lib/ownReadings.mjs";

const sourceId = "pintchecker-uk";
const url = "https://pintchecker.co.uk/venue/3";
const product = {
  drinkLabel: "Bud Light", category: "beer", servingSize: "Pint",
  printedPortion: "Pint", printedVolume: "568ml", printedAbv: "3.4%",
};
const branch = {
  venueRef: 3, venueId: "venue-1dyrfr0", venueName: "The Rochester Castle",
  publisherName: "The Rochester Castle", postcode: "N16 0NY", checkedAt: "2026-12-27T00:23:58.869Z",
  printedDate: "26 Dec, 14:27", observedAt: "2026-12-26", pageSha256: "a".repeat(64), prices: [0, 199],
};
const pack = {
  sourceId, source: "Pintchecker", currency: "GBP", readAt: "2026-12-27T00:24:00.000Z",
  sourceUrl: "https://pintchecker.co.uk/sitemap.xml", sourceSha256: "b".repeat(64),
  products: [product], branches: [branch],
};

function build(products = [product], held: UkPriceBundleRow[] = []) {
  const result: UkPriceBundleRow[] = [];
  const rows = branchMenuRows({ ...pack, products }, sourceId);
  addListingSiteRows([{ listing: { sourceId, publisher: pack.source }, rows }], {
    owners: new Map(), servedRefs: new Set(), baselineDays: ownReadingDays(held, new Map()),
    beerBoards: beerBoardServings(held, new Map()),
    report: { droppedRefusedHost: 0, droppedUnresolvedVenue: 0, droppedOlderThanOnRecord: 0 },
    push: row => result.push(row),
  });
  return result;
}

describe("Pintchecker branch prices", () => {
  it("keeps a full pint below £2 on its own branch and on the publisher's day", () => {
    const [row] = build();
    expect(row).toMatchObject({
      venueId: branch.venueId, drinkLabel: "Bud Light", category: "beer", servingSize: "Pint", priceGbp: 1.99,
      publisher: "Pintchecker", sourceUrl: url, observedAt: "2026-12-26", ...listingBundleDrinkFields(product, "beer"),
    });
    expect(isValidUkPriceBundleRow(row)).toBe(true);
    expect(authoritativeBundleRows([row!])).toEqual([row]);
    const review = directoryMenuIndex([], [pack]);
    expect(review.matches(row!)).toBe(true);
    for (const change of [
      { publisher: "Spooners" }, { sourceUrl: url + "2" }, { priceGbp: 0.78 },
      { servingSize: "Bottle" }, { observedAt: "2026-12-27" }, { venueId: "venue-another" },
    ]) expect(review.matches({ ...row!, ...change })).toBe(false);
    expect(isBranchBeerMenu(url)).toBe(true);
    expect(isWetherspoonPricePage(url)).toBe(true);
    for (const invalid of [url + "/", url + "?order", url + "#menu", url + "x", url.replace("3", "03"),
      url.replace("https", "http"), url.replace(".co.uk", ".co.uk.example.org"), pack.sourceUrl]) {
      expect(isWetherspoonPricePage(invalid)).toBe(false);
    }
  });

  it("requires a dated page receipt and one unambiguous publication day", () => {
    for (const change of [
      { printedDate: "just now", observedAt: "2026-12-27" }, { printedDate: "18h ago" },
      { printedDate: "46m ago" }, { printedDate: "2m ago", observedAt: "2026-12-27" },
      { printedDate: "30 Nov, 23:59", observedAt: "2026-11-30" },
    ]) {
      const rows = branchMenuRows({ ...pack, branches: [{ ...branch, ...change }] }, sourceId);
      expect(rows[0]?.observedAt).toBe(change.observedAt ?? branch.observedAt);
    }
    for (const change of [
      { printedDate: "today" }, { checkedAt: "2026-12-27T00:25:00Z" }, { observedAt: branch.checkedAt },
      { pageSha256: "" }, { observedAt: "2026-12-27" }, { printedDate: "27 Dec, 00:39" },
      { printedDate: "31 Nov, 09:00" }, { printedDate: "0h ago" }, { printedDate: "just now" },
    ]) expect(() => branchMenuRows({ ...pack, branches: [{ ...branch, ...change }] }, sourceId)).toThrow();
    expect(() => branchMenuRows({ ...pack, sourceUrl: url }, sourceId)).toThrow();
  });

  it("never interprets a calculated volume, an offer or a unit cost as a pint", () => {
    for (const mutation of [
      { printedPortion: "Standard" }, { printedVolume: "284ml" }, { printedPortion: "Bottle" },
      { printedPortion: "Any 2 for £6.60", servingSize: "Bottle" }, { printedPortion: "per unit", servingSize: "Not stated" },
      { printedPortion: "Half pint", printedVolume: "284ml" }, { printedPortion: "Pint", servingSize: "Half pint" },
    ]) expect(() => branchMenuRows({ ...pack, products: [{ ...product, ...mutation }] }, sourceId)).toThrow();
    const [unmeasured] = build([{ ...product, printedPortion: "Standard", servingSize: "Not stated" }]);
    expect(unmeasured).toMatchObject({ menuOnly: true, servingSize: "Not stated" });
    expect(isValidUkPriceBundleRow(unmeasured)).toBe(true);
    expect(authoritativeBundleRows([unmeasured!])).toEqual([]);
  });

  it("holds guest ale bands and rejects non-drink prices", () => {
    for (const change of [
      { drinkLabel: "Brewery - Christmas Ale" },
      { printedPortion: "Third pint", servingSize: "Third pint", printedVolume: "189ml" },
      { printedAbv: "missing" }, { printedAbv: "120.0%" },
      { printedPortion: "Standard", servingSize: "568ml" },
    ]) expect(() => branchMenuRows({ ...pack, products: [{ ...product, ...change }] }, sourceId)).toThrow();
    expect(build([{ ...product, printedPortion: "Bottle", servingSize: "Bottle" }])[0]?.servingSize).toBe("Bottle");
  });

  it("retains unclassified drinks on the menu without pricing a pin or displacing an identified drink", () => {
    const item = { ...product, category: "other", drinkLabel: "House selection", additional: true };
    const [extra] = build([item]);
    expect(extra).toMatchObject({ menuOnly: true, servingSize: "Pint", category: "other" });
    expect(isValidUkPriceBundleRow(extra)).toBe(true);
    expect(authoritativeBundleRows([extra!])).toEqual([]);
    const prior = { ...extra!, menuOnly: undefined, publisher: "Spooners", observedAt: "2026-11-15",
      sourceUrl: "https://chneau.github.io/spooners/?venue=3" };
    expect(bundleRowSupersedes(extra!, prior)).toBe(false);
    expect(bundleRowSupersedes(prior, extra)).toBe(true);
    expect(isValidUkPriceBundleRow({ ...extra, publisher: "Spooners" })).toBe(false);
    expect(isValidUkPriceBundleRow({ ...extra, sourceUrl: prior.sourceUrl })).toBe(false);
  });

  it("keeps different branch drinks alongside a newer rotating board without replacing a current pint", () => {
    const [pint] = build();
    const held: UkPriceBundleRow = { ...pint!, observedAt: "2026-12-27", lane: "site-harvest",
      publisher: "realalefinder.com", sourceUrl: "https://www.realalefinder.com/beerboard/?test" };
    expect(build([product], [held])).toEqual([]);
    const [extra] = build([product], [{ ...held, drinkLabel: "Greene King IPA" }]);
    expect(extra?.menuOnly).toBe(true);
    expect(isValidUkPriceBundleRow(extra)).toBe(true);
    expect(authoritativeBundleRows([extra!])).toEqual([]);
  });
});
