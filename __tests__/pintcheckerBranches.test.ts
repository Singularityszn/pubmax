import { describe, expect, it } from "vitest";
import { isBranchBeerMenu, isWetherspoonPricePage } from "@/lib/branchPriceSource";
import { listingBundleDrinkFields } from "@/lib/bundleDrinkFields";
import { branchMenuRows, guestAleRows } from "@/lib/harvest/branchMenuListings";
import { directoryMenuIndex } from "@/lib/harvest/directoryListings";
import {
  authoritativeBundleRows, bundlePricesForCategory, bundleRowSupersedes, isValidUkPriceBundleRow, type UkPriceBundleRow,
} from "@/lib/ukPriceBundle";
import { ukPriceBundleRowsFor } from "@/lib/ukPriceBundle.server";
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
  it("binds a guest table to the dated receipt, branch postcode and complete printed measures", () => {
    const menu = { ...pack, revisits: [branch] };
    const pub = { jdwPubId: "3", name: branch.publisherName, postcode: branch.postcode,
      fullAddress: "Stoke Newington, N16 0NY", statuses: ["Open"] };
    const rates = { ref: 3, observedAt: branch.observedAt, checkedAt: branch.checkedAt,
      pageSha256: branch.pageSha256, rates: [[0, 106, 160, 319]] };
    const guest = { publisher: pack.source, source: "https://pintchecker.co.uk/venue/", currency: "GBP",
      measurements: ["Third pint", "Half pint", "Pint"], products: [["Exmoor - Beast", "6.6%"]],
      branches: { [branch.venueId]: rates } };
    expect(guestAleRows(menu, guest, [pub]).map(row => row.priceGbp)).toEqual([1.06, 1.60, 3.19]);
    expect(() => guestAleRows(menu, guest, [{ ...pub, postcode: "N16 0NZ" }])).toThrow();
    for (const change of [{ ref: 4 }, { pageSha256: "b".repeat(64) }, { observedAt: "2026-12-25" },
      { rates: [[0, 106, 319, 160]] }, { rates: [[0, 106, 160]] }, { rates: [[0, 106, 160, 0]] }]) {
      const branches = { [branch.venueId]: { ...rates, ...change } };
      expect(() => guestAleRows(menu, { ...guest, branches }, [pub])).toThrow();
    }
  });

  it("keeps the package only when the complete catalogue line matches this Standard drink", () => {
    const label = "BuzzBallz White sangria";
    const item = {
      drinkLabel: label, category: "cocktail", printedPortion: "Standard", servingSize: "Not stated",
      printedVolume: "200ml", printedAbv: "13.5%",
    };
    const evidence = { label, description: "13.5% ABV 200ml ball, 2.7 units", prices: { 3: 500 } };
    const full = {
      ...pack, products: [item], branches: [{ ...branch, prices: [0, 500] }], standardPackages: { 0: evidence },
    };
    expect(branchMenuRows(full, sourceId)[0]).toMatchObject({
      drinkLabel: label, servingSize: "200ml ball", sourceUrl: url, priceGbp: 5, observedAt: branch.observedAt,
    });
    for (const description of [
      "200ml", "13.5% ABV 200ml can or 330ml bottle", "13.5% ABV 200ml can, 2.7 units with lemonade",
      "13.5% ABV 250ml bottle, 2.7 units", "10% ABV 200ml can, 2.0 units",
      "13.51% ABV 200ml can, 2.7 units",
    ]) {
      const stale = { ...full, standardPackages: { 0: { ...evidence, description } } };
      expect(branchMenuRows(stale, sourceId)[0]?.servingSize).toBe("Not stated");
    }
    for (const changes of [
      { drinkLabel: "Other drink" }, { printedItem: "Other label" }, { additional: true, category: "other" },
    ]) {
      const changed = { ...full, products: [{ ...item, ...changes }] };
      expect(branchMenuRows(changed, sourceId)[0]?.servingSize).toBe("Not stated");
    }
  });

  it("counts unchanged pints from a full receipt when it adds a dearer beer", async () => {
    const { rows } = await ukPriceBundleRowsFor("venue-1fz0jhj");
    const receipt = rows.filter((row) => row.sourceUrl === "https://pintchecker.co.uk/venue/7249");
    const pint = (drinkLabel: string, priceGbp: number) => expect.objectContaining({
      drinkLabel, priceGbp, servingSize: "Pint", observedAt: "2026-12-27",
    });
    expect(receipt).toEqual(expect.arrayContaining([
      pint("Greene King Ruddles Best", 2.2), pint("Mad Squirrel $umo", 4.1),
    ]));
    expect(bundlePricesForCategory(rows, "beer").listed?.priceGbp).toBe(2.2);
  });

  it("applies a later receipt only to the products it names", () => {
    const half = { ...product, printedPortion: "Half pint", printedVolume: "284ml", servingSize: "Half pint" };
    const extra = { ...product, drinkLabel: "Poretti" };
    const update = {
      ...branch, checkedAt: "2026-12-27T21:15:00.000Z", printedDate: "27 Dec, 20:00", observedAt: "2026-12-27",
      pageSha256: "c".repeat(64), prices: [0, 209, 2, 320],
    };
    const full = {
      ...pack, readAt: "2026-12-28T00:15:00.000Z", products: [product, half, extra],
      branches: [{ ...branch, prices: [0, 199, 1, 100] }], revisits: [update],
    };
    const menu = branchMenuRows(full, sourceId);
    expect(menu.map((r) => [r.drinkLabel, r.servingSize, r.priceGbp, r.observedAt])).toEqual([
      ["Bud Light", "Pint", 2.09, "2026-12-27"],
      ["Bud Light", "Half pint", 1, "2026-12-26"],
      ["Poretti", "Pint", 3.2, "2026-12-27"],
    ]);
    expect(branchMenuRows(full, sourceId, true)).toEqual(menu);
    expect(full.branches[0]!.prices).toEqual([0, 199, 1, 100]);
    expect(() => branchMenuRows({ ...full, revisits: [update, update] }, sourceId)).toThrow();
    for (const invalid of [
      { venueId: "venue-uk-n3" }, { venueRef: 72 }, { postcode: "N16 1AA" }, { publisherName: "Another pub" },
      { checkedAt: branch.checkedAt }, { pageSha256: branch.pageSha256 }, { pageSha256: "invalid" },
      { printedDate: "26 Dec, 14:27", observedAt: branch.observedAt },
      { printedDate: "26 Dec, 10:00", observedAt: branch.observedAt },
      { printedDate: "25 Dec, 20:00", observedAt: "2026-12-25" },
      { prices: [0, 180, 0, 190] }, { prices: [0] }, { prices: [3, 100] }, { prices: [1, 0] },
    ]) {
      expect(() => branchMenuRows({ ...full, revisits: [{ ...update, ...invalid }] }, sourceId)).toThrow();
    }
    const sameDay = { ...update, printedDate: "26 Dec, 14:28", observedAt: branch.observedAt };
    expect(branchMenuRows({ ...full, revisits: [sameDay] }, sourceId)[0]?.priceGbp).toBe(2.09);
  });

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
