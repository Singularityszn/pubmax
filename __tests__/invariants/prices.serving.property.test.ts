// Which rows may set a pint price. Each property carries its label:
// PROVED (exhaustive over the stated domain, or checked against the code) or
// HELD (no counterexample in 2000 runs plus every real row).

import { readFileSync } from "node:fs";

import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  beerPintServing, effectiveBeerServing, isBeerPintBundleRow, isBeerPintPriceRow, isCiderLabel, isRecordedPintPrice, listedBeerPintRow,
} from "@/lib/beerPintServing";
import { comparablePint, isComparablePintServing, isPintServingField, pintObservationTime } from "@/lib/comparablePint.mjs";
import { iePriceRow } from "@/lib/iePriceRow";
import { listedMenuPint } from "@/lib/listedMenuPint";
import { isPintPricedDrop } from "@/lib/pintDropPrice";
import { PINT_PRICE_BAND_GBP } from "@/lib/priceRowEligibility.mjs";
import { runtimeBundlePricesForCategory, runtimePintBundleRows } from "@/lib/runtimeBundlePrices";
import { bundleRowsByVenue, parseUkPriceBundleRows, type UkPriceBundleRow } from "@/lib/ukPriceBundle";

import { hostileNumber, printSeed, realIeRows, realLondonPriceRows, run, unicodeName } from "./pricesInvariantKit";

printSeed("prices.serving");

const NOW = Date.parse("2026-12-28T12:00:00Z");
const BEERS = ["Guinness", "Carling", "Peroni Nastro Azzurro", "Timothy Taylor’s Landlord", "Camden Hells", "Neck Oil", "Kronenbourg 1664", "London Pride", "Beavertown Gamma Ray", "House Lager", "Löwenbräu", "Wadworth 6X", "Other Half Green Diamond", "Half Moon IPA"];
const beer = fc.constantFrom(...BEERS);
/** Words that name a serving other than one pint, as a menu line or a serving field prints them. */
const OTHER_SERVINGS = ["half pint", "Half Pint", "1/2 pint", "½ pint", "2/3 pint", "⅔", "1/3", "bottle", "Bottle", "330ml bottle", "can", "440ml can", "330ml", "275 ml", "500ml", "2 pints", "4 pack", "jug", "pitcher", "schooner", "quarter pint", "pint x 2", "half"];
const otherServing = fc.constantFrom(...OTHER_SERVINGS);
const unknownServing = fc.constantFrom(undefined, null, "", " ", "unknown", "Unknown", "UNKNOWN");
const pintServing = fc.constantFrom("pint", "Pint", "PINT", " pint ", "568ml", "568 ml", "Draught", "On tap");

let ukRows: UkPriceBundleRow[] | null = null;
const realUkRows = () => (ukRows ??= parseUkPriceBundleRows(JSON.parse(readFileSync("public/data/uk_prices/rows.json", "utf8"))));
const listedRow = (over: Partial<UkPriceBundleRow>): UkPriceBundleRow => ({
  venueId: "venue-uk-n1", name: "Pub", category: "beer", priceGbp: 5, lane: "site-harvest", standing: "listed",
  sourceUrl: "https://pub.example/menu", publisher: "pub.example", observedAt: "2026-12-01", basis: null, sampleSize: null, ...over,
});

describe("serving: a half, a bottle or another serving never supplies a pint price", () => {
  it("PROVED from the code: a stated measure other than pint is never a comparable pint", async () => {
    await fc.assert(fc.property(fc.constantFrom("half", "other", "bottle", "single", "double", "glass", "", "Pint", "PINT", 1), unicodeName, (measure, label) => {
      expect(isComparablePintServing({ measure: measure as never, cheapestPint: label })).toBe(false);
    }), run);
  });

  // A bare "half" or "schooner" BEFORE a name reads as part of the name (lib/drinkMeasureText.mjs:56).
  // That case is in prices.counterexamples. Here those two words follow the name.
  it("HELD: a beer name with another serving beside it is never a comparable pint, a beer pint or a recorded pint", async () => {
    await fc.assert(fc.property(beer, otherServing, fc.boolean(), fc.constantFrom(" ", ", ", " - ", " (", " / "), (name, serving, wantsFirst, joint) => {
      const first = wantsFirst && serving !== "half" && serving !== "schooner";
      const label = first ? `${serving}${joint}${name}` : `${name}${joint}${serving}`;
      expect(isComparablePintServing({ cheapestPint: label })).toBe(false);
      expect(comparablePint({ cheapestPrice: 5, priceSource: "Menu", cheapestPint: label })).toBeNull();
      expect(beerPintServing("beer", "pint", label)).toBe(false);
      expect(isRecordedPintPrice({ category: "beer", servingSize: "pint", drinkLabel: label, standing: "listed", priceGbp: 5 })).toBe(false);
    }), run);
  });

  it("HELD: a serving field that names another serving never makes a beer pint, for any beer name", async () => {
    await fc.assert(fc.property(beer, otherServing, hostileNumber, (name, serving, price) => {
      expect(isPintServingField(serving)).toBe(false);
      expect(beerPintServing("beer", serving, name)).toBe(false);
      expect(listedBeerPintRow({ category: "beer", servingSize: serving, drinkLabel: name })).toBe(false);
      expect(isBeerPintBundleRow(listedRow({ drinkLabel: name, servingSize: serving, priceGbp: price }))).toBe(false);
      expect(runtimePintBundleRows([listedRow({ drinkLabel: name, servingSize: serving, priceGbp: price })])).toEqual([]);
    }), run);
  });

  it("PROVED from the code: no other drink category is ever a beer pint", async () => {
    await fc.assert(fc.property(fc.constantFrom("wine", "spirits", "cocktail", "cider", "soft", "coffee", "", "Beer", "BEER", null, undefined, 1),
      fc.oneof(pintServing, unknownServing, otherServing), fc.oneof(beer, unicodeName, fc.constant(null)), fc.boolean(), (category, serving, label, legacy) => {
        expect(beerPintServing(category, serving, label, legacy)).toBe(false);
        expect(isRecordedPintPrice({ category: String(category), servingSize: serving as string | null, drinkLabel: label })).toBe(false);
      }), run);
  });

  it("HELD: a Pint Drop sets a pint price only for a positive price, a pint measure and a beer", async () => {
    const drop = fc.record({
      priceGbp: fc.oneof(hostileNumber, fc.constant(null)), measure: fc.constantFrom("pint", "half", "125ml", "175ml", "250ml", "bottle", "single", "double", "other", "glass", null, undefined),
      drink: fc.oneof(beer, fc.constantFrom("House red", "Gin and tonic", "Tap water", "Cider", "Guinness 0.0", "", null), otherServing),
      provenance: fc.constantFrom("contributor", "demo", null), optimistic: fc.constantFrom(undefined, true),
    });
    await fc.assert(fc.property(drop, (candidate) => {
      if (!isPintPricedDrop(candidate as never)) return;
      expect(Number.isFinite(candidate.priceGbp) && (candidate.priceGbp as number) > 0).toBe(true);
      // A measure off the closed list is an unknown serving, and an unknown serving is a pint (lib/drinkMeasure.ts:98).
      expect(["half", "125ml", "175ml", "250ml", "bottle", "single", "double", "other"]).not.toContain(candidate.measure);
      expect(candidate.provenance).not.toBe("demo");
      expect(candidate.optimistic).toBeUndefined();
      expect(/house red|gin|water|cider|0\.0/i.test(candidate.drink ?? "")).toBe(false);
      expect(OTHER_SERVINGS).not.toContain(candidate.drink);
    }), run);
  });
});

describe("serving: an unknown serving counts as a pint (pound rows)", () => {
  it("PROVED over 14 beer names and 7 unknown servings: a beer with no stated serving is a pint and keeps its price", () => {
    for (const name of BEERS) {
      for (const serving of [undefined, null, "", " ", "unknown", "Unknown", "UNKNOWN"]) {
        expect(beerPintServing("beer", serving, name)).toBe(true);
        expect(effectiveBeerServing("beer", serving ?? null, name)).toBe("pint");
        const row = listedRow({ drinkLabel: name, ...(typeof serving === "string" ? { servingSize: serving } : {}), priceGbp: 5.4 });
        expect(runtimeBundlePricesForCategory([row], "beer", NOW).listed?.priceGbp).toBe(5.4);
      }
    }
  });

  it("HELD: the effective serving is stable when it is read twice", async () => {
    await fc.assert(fc.property(fc.constantFrom("beer", "wine", "cider"), fc.oneof(pintServing, unknownServing.filter((s) => s !== undefined), otherServing), fc.oneof(beer, unicodeName), (category, serving, label) => {
      const once = effectiveBeerServing(category, serving as string | null, label);
      expect(effectiveBeerServing(category, once, label)).toBe(once);
    }), run);
  });
});

describe("serving: cider is never the cheapest beer and a wine-only pub has no pint price", () => {
  it("HELD: a label that says cider or cyder is a cider and never a beer pint, unless it is a shandy or a cocktail", async () => {
    await fc.assert(fc.property(fc.constantFrom("", "Aspall ", "Draught ", "Strongbow ", "Thatchers Gold ", "House "), fc.constantFrom("cider", "Cider", "CIDER", "cyder", "Cyder"), fc.constantFrom("", " 4.5%", " (medium dry)"), pintServing, hostileNumber, (lead, word, tail, serving, price) => {
      const label = `${lead}${word}${tail}`;
      expect(isCiderLabel(label)).toBe(true);
      expect(listedBeerPintRow({ category: "beer", servingSize: serving, drinkLabel: label })).toBe(false);
      expect(isBeerPintBundleRow(listedRow({ drinkLabel: label, servingSize: serving, priceGbp: price }))).toBe(false);
      expect(isBeerPintPriceRow({ price_gbp: price, pint_name: label } as never)).toBe(false);
      expect(runtimeBundlePricesForCategory([listedRow({ drinkLabel: label, servingSize: serving, priceGbp: 4 })], "beer", NOW).listed).toBeNull();
    }), run);
  });

  it("HELD: a pub that lists only cider, wine or spirits has no listed pint, so its area estimate stands", async () => {
    const row = fc.record({
      category: fc.constantFrom("wine", "spirits", "cocktail", "soft"), priceGbp: fc.integer({ min: 200, max: 1200 }).map((p) => p / 100),
      drinkLabel: fc.constantFrom("House red", "Malbec", "Prosecco", "Gin and tonic", "Espresso martini", "Coca-Cola"), servingSize: fc.constantFrom("175ml", "Glass", "Single", "pint", undefined),
    }).map((over) => listedRow(over as Partial<UkPriceBundleRow>));
    const estimate = listedRow({ lane: "estimate", standing: "estimate", sourceUrl: null, publisher: null, basis: "locality:Camden", sampleSize: 12, priceGbp: 5.6 });
    await fc.assert(fc.property(fc.array(row, { minLength: 1, maxLength: 6 }), (rows) => {
      const prices = runtimeBundlePricesForCategory([...rows, estimate], "beer", NOW);
      expect(prices.listed).toBeNull();
      expect(prices.estimate?.priceGbp).toBe(5.6);
    }), run);
  });
});

describe("serving: the comparable pint and the listed menu pint never change a price", () => {
  it("HELD: a comparable pint is the same positive price that came in, or nothing", async () => {
    await fc.assert(fc.property(fc.oneof(hostileNumber, fc.constant(null)), fc.constantFrom("Menu", "", " ", null), fc.constantFrom(undefined, null, "", "Sunday roast"),
      fc.constantFrom(undefined, null, "pint", "half"), fc.oneof(beer, otherServing, fc.constant(undefined)), (cheapestPrice, priceSource, anchorLabel, measure, cheapestPint) => {
        const pint = comparablePint({ cheapestPrice, priceSource, anchorLabel, measure, cheapestPint } as never);
        if (pint === null) return;
        expect(pint).toBe(cheapestPrice);
        expect(Number.isFinite(pint) && pint > 0).toBe(true);
        expect(typeof priceSource === "string" && priceSource.trim().length > 0).toBe(true);
        expect(anchorLabel == null || anchorLabel === "").toBe(true);
        expect(measure == null || measure === "pint").toBe(true);
      }), run);
  });

  it("HELD: the listed menu pint is a stated pint of a beer at the listed price, never a cider or another serving", async () => {
    await fc.assert(fc.property(fc.oneof(beer, fc.constantFrom("Aspall Cyder", "Strongbow", "", undefined)), fc.oneof(pintServing, otherServing, unknownServing), fc.integer({ min: 100, max: 1500 }), (drinkLabel, servingSize, pence) => {
      const pint = listedMenuPint({ priceGbp: pence / 100, sourceUrl: "https://pub.example/menu", observedAt: "2026-12-01", drinkLabel, servingSize } as never);
      if (pint === null) return;
      expect(pint.priceGbp).toBe(pence / 100);
      expect(isPintServingField(servingSize)).toBe(true);
      expect(isCiderLabel(pint.drinkLabel)).toBe(false);
      expect(BEERS).toContain(pint.drinkLabel);
    }), run);
  });

  it("HELD: an observation time is never in the future and never comes from an invalid day", async () => {
    const day = fc.oneof(fc.constantFrom("2026-12-28", "2026-12-29", "2027-01-01", "2026-02-30", "2026-13-01", "", "yesterday", "2026-12-28T23:59:59Z", "2026-12-28T11:00:00+00:00", "2026-12-28T12:00:01Z", null),
      fc.date({ min: new Date("2019-01-01"), max: new Date("2028-01-01"), noInvalidDate: true }).map((d) => d.toISOString()));
    await fc.assert(fc.property(day, (observedAt) => {
      const time = pintObservationTime(observedAt as never, NOW);
      if (time === null) return;
      expect(time).toBeLessThanOrEqual(Date.parse("2026-12-28T23:59:59Z"));
      expect(new Date(time).toISOString().slice(0, 10)).toBe(String(observedAt).slice(0, 10));
    }), run);
  });
});

describe("serving: every real row", () => {
  const OTHER = /\b(?:half(?:[\s-]*(?:a\s+)?pint)|halves|bottles?|bottled|btl|cans?|330\s?ml|275\s?ml|440\s?ml|500\s?ml|schooner|2\/3|1\/2|1\/3|jug|pitcher|pack)\b|[½⅓⅔]/i;
  // Beers whose names hold a serving word. Each is sold as a pint in the row that names it.
  const NAMED_AFTER_A_SERVING = /fizzy cherry cola bottle|puns brings cans|tin man/i;

  it("HELD: no real UK row whose label or serving names another serving, a cider or a perry sets a pint price (765,221 rows)", () => {
    const rows = realUkRows();
    expect(rows.length).toBeGreaterThan(700_000);
    const pints = runtimePintBundleRows(rows.filter((row) => row.category === "beer" && row.standing === "listed")).filter(isBeerPintBundleRow);
    expect(pints.length).toBeGreaterThan(40_000);
    for (const row of pints) {
      const label = row.drinkLabel ?? "";
      expect(/\bcyder\b|\bcider\b|\bperry\b/i.test(label), `${row.venueId} ${label}`).toBe(false);
      if (!NAMED_AFTER_A_SERVING.test(label)) expect(OTHER.test(label), `${row.venueId} ${label}`).toBe(false);
      expect(row.servingSize === undefined || isPintServingField(row.servingSize) || /^(?:1\s*)?pt$/i.test(row.servingSize.trim()), `${row.venueId} ${row.servingSize}`).toBe(true);
      expect(row.priceGbp > 0 && row.priceGbp <= PINT_PRICE_BAND_GBP.maxGbp).toBe(true);
    }
  });

  it("HELD: every real pub's listed pint is the price of one of its own beer rows (never invented), for 10,000+ UK pubs", () => {
    let priced = 0;
    for (const [venueId, rows] of bundleRowsByVenue(realUkRows())) {
      const { listed } = runtimeBundlePricesForCategory(rows, "beer", NOW);
      if (!listed) continue;
      priced += 1;
      expect(rows.some((row) => row.category === "beer" && row.standing === "listed" && row.priceGbp === listed.priceGbp && row.sourceUrl === listed.sourceUrl), venueId).toBe(true);
    }
    expect(priced).toBeGreaterThan(10_000);
  });

  it("HELD: no real Irish half, bottle or can sets a pint price, and every Irish pint is one of the pub's own stated pints (3,968 rows)", () => {
    const rows = realIeRows().map(iePriceRow).filter((row): row is UkPriceBundleRow => row !== null);
    expect(rows.length).toBe(realIeRows().length);
    for (const row of rows) {
      if (row.category === "beer" && row.servingSize !== undefined && !/^pint$/i.test(row.servingSize)) {
        expect(runtimePintBundleRows([row]).filter(isBeerPintBundleRow), `${row.venueId} ${row.servingSize}`).toEqual([]);
      }
    }
    for (const [venueId, held] of bundleRowsByVenue(rows)) {
      const { listed } = runtimeBundlePricesForCategory(held, "beer", NOW);
      if (!listed) continue;
      expect(held.some((row) => row.category === "beer" && /^pint$/i.test(row.servingSize ?? "") && row.priceGbp === listed.priceGbp), venueId).toBe(true);
    }
  });

  it("HELD: no real London row whose name says cider, half or bottle is a beer pint row (4,069 rows)", () => {
    const rows = realLondonPriceRows();
    expect(rows.length).toBeGreaterThan(4000);
    for (const row of rows) {
      if (!isBeerPintPriceRow(row)) continue;
      const name = String((row as { pint_name?: unknown }).pint_name ?? "");
      expect(/\bcyder\b|\bcider\b/i.test(name), name).toBe(false);
      if (!NAMED_AFTER_A_SERVING.test(name)) expect(OTHER.test(name), name).toBe(false);
      expect(row.price_gbp === null || (row.price_gbp >= PINT_PRICE_BAND_GBP.minGbp - 0.011 && row.price_gbp <= PINT_PRICE_BAND_GBP.maxGbp)).toBe(true);
    }
  });
});
