import { describe, expect, it } from "vitest";
import { removeRepeatedMenuReadings, type MenuReadingPair } from "@/lib/harvest/menuReadingPairs";
import { normalizeSiteHarvestLedgerRow } from "@/lib/siteHarvestLedgerCore";
import { ukPriceBundleCollectKey, type UkPriceBundleRow } from "@/lib/ukPriceBundle";

const prior: UkPriceBundleRow = {
  venueId: "venue-uk-n123", name: "The Arms", category: "wine", drinkLabel: "Rioja", priceGbp: 6.5,
  lane: "site-harvest", standing: "listed", sourceUrl: "https://example.org/menu", publisher: "example.org",
  servingSize: "125ml", observedAt: "2026-12-02T00:00:00Z", basis: null, sampleSize: null,
};
const latest: UkPriceBundleRow = {
  ...prior, drinkLabel: "Rioja, Spain", servingSize: "125 (unit not stated)", menuOnly: true, observedAt: "2026-12-25T00:00:00Z",
};
const match: MenuReadingPair = {
  venueId: prior.venueId, sourceUrl: prior.sourceUrl!, earlier: prior.observedAt, later: latest.observedAt,
  drinks: [{
    priceGbp: 6.5,
    before: { category: "wine", drinkLabel: "Rioja", servingSize: "125ml" },
    after: { category: "wine", drinkLabel: "Rioja, Spain", servingSize: "125 (unit not stated)", menuOnly: true },
  }],
};

function selected(inputs: UkPriceBundleRow[], reviews = [match]) {
  const held = new Map(inputs.map((row) => [ukPriceBundleCollectKey(row), row]));
  removeRepeatedMenuReadings(held, reviews);
  return [...held.values()];
}

describe("two readings of one menu item", () => {
  it("uses the checked serving without inferring ml or changing other equal-price wines", () => {
    const other = { ...prior, drinkLabel: "Rioja Blanco" };
    const glass = { ...prior, servingSize: "175ml" };
    expect(selected([latest, prior, other, glass])).toEqual([latest, other, glass]);
    expect(selected([prior, latest])).toEqual([latest]);
    expect(selected([prior])).toEqual([prior]);
    expect(selected([latest])).toEqual([latest]);
    expect(selected([prior, latest], [])).toEqual([prior, latest]);
    expect(selected([latest, prior], [match, match])).toEqual([latest]);
  });

  it.each([
    { venueId: "other" }, { sourceUrl: "https://example.org/other" }, { servingSize: "Bottle" },
    { priceGbp: 6.6 }, { observedAt: "2026-12-14T00:00:00Z" }, { lane: "listing-site" as const },
    { drinkLabel: "Rioja Reserva" }, { category: "other" }, { priceColumn: 1 },
  ])("preserves both items when the review differs by %j", (change) => {
    expect(selected([{ ...prior, ...change }, latest])).toHaveLength(2);
    expect(selected([prior, { ...latest, ...change }])).toHaveLength(2);
  });

  it("never trades away a restricted serving on an unreviewed change", () => {
    expect(selected([prior, { ...latest, menuOnly: undefined }])).toHaveLength(2);
    expect(selected([{ ...prior, menuOnly: true }, latest])).toHaveLength(2);
  });

  it("does not remove a row if the review points at itself or travels backwards", () => {
    const before = match.drinks[0]!.before;
    expect(selected([prior], [{ ...match, later: match.earlier, drinks: [{ priceGbp: 6.5, before, after: before }] }])).toEqual([prior]);
    const early = "2026-10-20T00:00:00Z";
    expect(selected([prior, { ...latest, observedAt: early }], [{ ...match, later: early }])).toHaveLength(2);
  });

  it("removes the printed bottle size only from its glass and keeps the original receipt", () => {
    const oldGlass = { ...prior, servingSize: "75ml" };
    const newerGlass = { ...oldGlass, drinkLabel: "Rioja, Spain (75cl)", observedAt: latest.observedAt };
    const bottle = { ...newerGlass, servingSize: "75cl Bottle", priceGbp: 48 };
    const review: MenuReadingPair = { ...match, drinks: [{
      priceGbp: 6.5,
      before: { category: "wine", drinkLabel: "Rioja", servingSize: "75ml" },
      after: { category: "wine", drinkLabel: "Rioja, Spain (75cl)", servingSize: "75ml" },
      correction: { drinkLabel: "Rioja, Spain" },
    }] };
    const inputs = [oldGlass, newerGlass, bottle];
    expect(selected(inputs, [review])).toEqual(expect.arrayContaining([
      expect.objectContaining({ ...newerGlass, drinkLabel: "Rioja, Spain" }), bottle,
    ]));
    expect(newerGlass.drinkLabel).toBe("Rioja, Spain (75cl)");
    const another = { ...oldGlass, drinkLabel: "Rioja, Spain", priceGbp: 11 };
    expect(selected([...inputs, another], [review])).toEqual([...inputs, another]);
    const invalid = { ...review, drinks: [{ ...review.drinks[0]!, correction: { drinkLabel: "" } }] };
    expect(selected(inputs, [invalid])).toEqual(inputs);
  });

  it("keeps the later date when a corrected name matches the original", () => {
    const old = { ...prior, servingSize: "Bottle", drinkLabel: "Cava Brut" };
    const later = { ...old, observedAt: latest.observedAt, drinkLabel: "Sparkling Cava Brut" };
    const review: MenuReadingPair = { ...match, drinks: [{
      priceGbp: old.priceGbp,
      before: { category: "wine", drinkLabel: "Cava Brut", servingSize: "Bottle" },
      after: { category: "wine", drinkLabel: "Sparkling Cava Brut", servingSize: "Bottle" },
      correction: { drinkLabel: "Cava Brut" },
    }] };
    expect(selected([old, later], [review])).toMatchObject([{ ...old, observedAt: later.observedAt }]);
  });

  it("uses the board's product when its name already includes the brewery", () => {
    const tap = { sourceUrl: "https://www.realalefinder.com/beerboard/?the-lion-tavern-liverpool",
      category: "beer", drinkLabel: "Lancaster Lancaster Blonde", servingSize: "Pint" };
    expect(normalizeSiteHarvestLedgerRow(tap).drinkLabel).toBe("Lancaster Blonde");
    expect(normalizeSiteHarvestLedgerRow({ ...tap, sourceUrl: "https://example.org/beer" }).drinkLabel).toBe(tap.drinkLabel);
    expect(normalizeSiteHarvestLedgerRow({ ...tap, drinkLabel: "Maxim Double Maxim" }).drinkLabel).toBe("Maxim Double Maxim");
  });

  it("keeps the Hermitage ginger beer as a packaged alcoholic drink", () => {
    const bottle = { sourceUrl: "https://hermitagebar.com/drink", category: "beer",
      drinkLabel: "Crabbies Ginger Beer", servingSize: "500ml", menuOnly: true as const };
    expect(normalizeSiteHarvestLedgerRow(bottle)).toEqual({ ...bottle, category: "other" });
  });
});
