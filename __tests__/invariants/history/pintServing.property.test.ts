import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import type { PintDrop } from "@/lib/pintDropShared";
import type { PubComparisonEvidence } from "@/lib/pubComparison";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";

import { check } from "./support";

// CLASS: pint serving and drink kind. A pub's pint figure comes only from a
// pint of beer. A half, a bottle or a cider never gives it, and a beer whose
// serving is not recorded still does.

const beer = fc.constantFrom("Carling", "Guinness", "Peroni", "Timothy Taylor Landlord", "Camden Hells");
const smallerInName = fc.constantFrom(
  (name: string) => `${name} half pint`,
  (name: string) => `Half pint ${name}`,
  (name: string) => `${name} 1/2 pint`,
  (name: string) => `${name} 330ml`,
  (name: string) => `${name} bottle`,
  (name: string) => `${name} 2/3`,
  (name: string) => `${name} schooner`,
);
const smallerField = fc.constantFrom("half", "Half Pint", "330ml", "Bottle", "2/3 pint", "175ml", "25ml");
const pintField = fc.constantFrom(undefined, "pint", "Pint", "568ml", "568 ml");
const pourField = fc.constantFrom("Draught", "draught", "On tap", "Cask", "Keg", "House Cask", "Draught Beer");
const cider = fc.constantFrom("Strongbow", "Aspall Cyder", "Thatchers Gold Cider", "Inch's Cider", "Stowford Press");
const pence = fc.integer({ min: 300, max: 900 });

type Listing = { label: string; serving: string | undefined; pence: number; pint: boolean };
const pintListing = fc.record({ label: beer, serving: pintField, pence, pint: fc.constant(true) });
const smallerListing = fc.oneof(
  fc.record({ label: fc.tuple(beer, smallerInName).map(([name, shape]) => shape(name)), serving: fc.constant(undefined), pence, pint: fc.constant(false) }),
  fc.record({ label: beer, serving: smallerField, pence, pint: fc.constant(false) }),
);

function beerRow(listing: Listing): UkPriceBundleRow {
  return {
    venueId: "venue-uk-history",
    name: "The History Arms",
    category: "beer",
    priceGbp: listing.pence / 100,
    lane: "site-harvest",
    standing: "listed",
    sourceUrl: "https://history-arms.example/drinks",
    publisher: null,
    observedAt: "2026-11-05T12:00:00.000Z",
    basis: null,
    sampleSize: null,
    drinkLabel: listing.label,
    ...(listing.serving === undefined ? {} : { servingSize: listing.serving }),
  };
}

describe("history: pint serving and drink kind", () => {
  it("a pub's pint figure never comes from a smaller serving", async () => {
    const { bundlePricesForCategory } = await import("@/lib/ukPriceBundle");
    const listings = fc.array(fc.oneof(pintListing, smallerListing), { minLength: 1, maxLength: 6 });
    await check(fc.property(listings, (rows: Listing[]) => {
      const listed = bundlePricesForCategory(rows.map((row) => beerRow(row)), "beer").listed;
      const pints = rows.filter((row) => row.pint).map((row) => row.pence);
      if (pints.length === 0) expect(listed).toBeNull();
      else expect(pints).toContain(Math.round((listed?.priceGbp ?? 0) * 100));
    }));
  });

  it("a cider is never the pub's beer price", async () => {
    const { bundlePricesForCategory } = await import("@/lib/ukPriceBundle");
    await check(fc.property(fc.array(fc.record({ label: cider, serving: pintField, pence, pint: fc.constant(false) }), { minLength: 1, maxLength: 4 }), (rows: Listing[]) => {
      expect(bundlePricesForCategory(rows.map((row) => beerRow(row)), "beer").listed).toBeNull();
    }));
  });

  it("a serving field that names only the pour is a pint, and a smaller measure is not", async () => {
    const { isPintDrinkServing } = await import("@/lib/drinkMeasure");
    await check(fc.property(beer, pourField, smallerField, (name, pour, smaller) => {
      expect(isPintDrinkServing(name, pour), `${name} / ${pour}`).toBe(true);
      expect(isPintDrinkServing(name, smaller), `${name} / ${smaller}`).toBe(false);
    }));
  });

  it("a beer with no recorded serving is compared as a pint, and a named half is not", async () => {
    const { comparisonEvidenceEligible } = await import("@/lib/pubComparison");
    const evidence = (drinkLabel: string, pricePence: number): PubComparisonEvidence => ({
      category: "beer",
      drinkLabel,
      serving: null,
      pricePence,
      sourceClass: "listed",
      sourceKind: "site-harvest",
      sourceUrl: "https://history-arms.example/drinks",
      publisher: null,
      date: "2026-11-05",
      dateMeaning: "source-read",
      eligible: true,
    });
    await check(fc.property(beer, smallerInName, pence, (name, shape, price) => {
      expect(comparisonEvidenceEligible(evidence(name, price)), name).toBe(true);
      expect(comparisonEvidenceEligible(evidence(shape(name), price)), shape(name)).toBe(false);
    }));
  });

  it("a half logged by a drinker is never listed as a pint", async () => {
    const { pintDropDrinksForMenu } = await import("@/lib/pintDropDrinks");
    const { isPintDrinkServing } = await import("@/lib/drinkMeasure");
    const logged = fc.record({ name: beer, measure: fc.constantFrom("half", "bottle"), pence });
    await check(fc.property(fc.uniqueArray(logged, { minLength: 1, maxLength: 4, selector: (row) => `${row.name}|${row.measure}|${row.pence}` }), (rows) => {
      const drops = rows.map((row, index) => ({
        id: `drop-${index}`,
        venueId: "venue-history",
        handle: "history",
        drink: row.name,
        measure: row.measure,
        priceGbp: row.pence / 100,
        passedDownNote: "",
        era: "",
        provenance: "user",
        status: "visible",
        createdAt: "2026-11-05T12:00:00.000Z",
      }) as unknown as PintDrop);
      const menu = pintDropDrinksForMenu(drops);
      expect(menu.length).toBe(rows.length);
      for (const drink of menu) expect(isPintDrinkServing(drink.name, drink.servingSize), `${drink.name} / ${drink.servingSize}`).toBe(false);
    }));
  });
});
