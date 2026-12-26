import { expect, it } from "vitest";
import { isBeerPintBundleRow, isRecordedPintPrice } from "@/lib/beerPintServing";
import { alcoholTypeForDrink } from "@/lib/drinks";
import { isNonAlcoholicDrink, namesZeroBeer } from "@/lib/nonAlcoholicDrinks";
import { normalizeSiteHarvestLedgerRow } from "@/lib/siteHarvestLedgerCore";
import { parseUkPriceBundleRows, type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { venueDisplayMenuUpdates } from "@/lib/venuePriceUpdates";

const glass: UkPriceBundleRow = {
  venueId: "venue-1ezx1ur", name: "Holly Tree", lane: "site-harvest", standing: "listed",
  observedAt: "2026-12-26T04:54:51.521Z", publisher: "thehollytreepub.co.uk",
  sourceUrl: "https://thehollytreepub.co.uk/wp-content/uploads/sites/7/2026/11/TAP-LIST.pdf",
  category: "wine", drinkLabel: "Maia Organic Prosecco Spumante", servingSize: "125ml", priceGbp: 7.4,
  basis: null, sampleSize: null,
};

it("rejects a conflicting strength before a direct menu can expose it as alcohol-free", () => {
  const error = {
    ...glass, observedAt: "2026-12-16T04:36:56.410Z", category: "alcohol-free", priceGbp: 34,
    drinkLabel: "Maia Organic Prosecco Spumante - Veneto, Italy - 11% (organic) 7.40",
  };
  const bottle = { ...glass, servingSize: "Bottle", priceGbp: 34 };
  const low = { ...glass, category: "alcohol-free", drinkLabel: "Nirvana IPA 0.5%", servingSize: "440ml" };
  const rows = parseUkPriceBundleRows([error, glass, bottle, low]);
  expect(rows).toEqual([glass, bottle, low]);
  expect(venueDisplayMenuUpdates(rows).map((item) => [item.priceGbp, item.servingSize]))
    .toEqual([[7.4, "125ml"], [34, "Bottle"], [7.4, "440ml"]]);
});

it.each(["Kamina Merlot (8% ABV low-alcohol)", "Low Alcohol Wine (5%)", "Low Alcohol Cider 1.0%", "Low Alcohol 0,9%"])(
  "keeps %s out of low and no alcohol results", (name) => {
    expect(isNonAlcoholicDrink(name)).toBe(false);
    expect(alcoholTypeForDrink({ name })).not.toBe("low-no");
    expect(alcoholTypeForDrink({ name, category: "alcohol-free" })).not.toBe("low-no");
    expect(parseUkPriceBundleRows([{ ...glass, category: "alcohol-free", drinkLabel: name }])).toEqual([]);
  },
);

it.each(["Lucky Saint 0.5%", "Alcohol-free 0,5%", "Guinness 0.0%", "Non-alcoholic 0%"])(
  "keeps the existing low or no option %s", (name) => {
    expect(isNonAlcoholicDrink(name)).toBe(true);
  },
);

it.each([["Birra Moretti Zero", "330ml"], ["Corona Cero", undefined]] as const)(
  "keeps the named %s out of regular beer and never invents its serving", (drinkLabel, servingSize) => {
    const receipt = { category: "beer", drinkLabel, priceGbp: 4.75, servingSize };
    const checked = normalizeSiteHarvestLedgerRow(receipt);
    expect(checked).toEqual({ ...receipt, category: "alcohol-free" });
    expect(receipt.category).toBe("beer");
    expect(isBeerPintBundleRow({ ...glass, ...receipt, servingSize: "Pint" })).toBe(false);
    expect(namesZeroBeer(drinkLabel)).toBe(true);
    const row = { ...glass, ...checked };
    expect(isRecordedPintPrice(row)).toBe(false);
    expect(venueDisplayMenuUpdates([row])).toMatchObject([{ category: "alcohol-free", drinkName: drinkLabel }]);
  },
);

it.each(["Birra Moretti", "Corona", "Oakham - Below Zero", "Birra Moretti Zero with 5% lager"])(
  "never reclassifies the beer %s from one word alone", (drinkLabel) => {
    expect(normalizeSiteHarvestLedgerRow({ category: "beer", drinkLabel }).category).toBe("beer");
    expect(namesZeroBeer(drinkLabel)).toBe(false);
  },
);

it("keeps the Star's tequila-free grapefruit drink separate from an ordinary Paloma", () => {
  const drink: UkPriceBundleRow = {
    ...glass, venueId: "venue-uk-n334369944", name: "Star in Shoreditch", publisher: "starinshoreditch.co.uk",
    sourceUrl: "https://starinshoreditch.co.uk/wp-content/uploads/2026/07/SIS-Cocktail-Menu-Spring-2026.pdf",
    category: "alcohol-free", drinkLabel: "Paloma Tequila Free", servingSize: "Not stated", priceGbp: 6,
  };
  expect(venueDisplayMenuUpdates([drink])).toHaveLength(1);
  expect(venueDisplayMenuUpdates([{ ...drink, venueId: glass.venueId }])).toEqual([]);
  expect(venueDisplayMenuUpdates([{ ...drink, sourceUrl: glass.sourceUrl }])).toEqual([]);
  expect(venueDisplayMenuUpdates([{ ...drink, drinkLabel: "Paloma Tequila" }])).toEqual([]);
});

it("matches the two older Bell on the Green packs to their measured menu entries", () => {
  const read = {
    venueId: "venue-uk-n6374297856", sourceUrl: "https://thebellonthegreen.com/drinks/",
    observedAt: "2026-09-21T18:25:47.604Z",
  };
  const pride = { ...read, category: "wine", drinkLabel: "London Pride 500ml", priceGbp: 4 };
  const magners = { ...read, category: "beer", drinkLabel: "Magners 568ml", priceGbp: 4.25 };
  expect(normalizeSiteHarvestLedgerRow(pride)).toMatchObject({
    category: "beer", drinkLabel: "London Pride", servingSize: "500ml", menuOnly: true,
  });
  expect(normalizeSiteHarvestLedgerRow(magners)).toMatchObject({
    category: "other", drinkLabel: "Magners", servingSize: "568ml", menuOnly: true,
  });
  for (const changed of [
    { ...pride, venueId: "another" }, { ...pride, observedAt: "2026-11-01" },
    { ...pride, sourceUrl: "https://another.example.org" }, { ...pride, drinkLabel: "London Pride Reserve 500ml" },
  ]) {
    expect(normalizeSiteHarvestLedgerRow(changed).category).toBe("wine");
  }
});

it.each([
  "Inches Apple", "Orchard Thieves", "CORNISH ORCHARD BLUSH", "CORNISH ORCHARD GOLDEN",
  "Gwynt Y Ddraig Black Dragon", "Iford Wild Juice 4.7%", "Weston’s Old Rosie",
  "Biddenden Vineyard Biddies Berries", "Broome Farm Blossom (Medium Dry)",
])("keeps %s as cider when the operator omits the word cider", (drinkLabel) => {
  const receipt = { drinkLabel, category: "beer", servingSize: "Pint", priceGbp: 4.8 };
  const actual = normalizeSiteHarvestLedgerRow(receipt);
  expect(actual).toEqual({ ...receipt, category: "other" });
  expect(isBeerPintBundleRow({ ...glass, ...receipt })).toBe(false);
  expect(isRecordedPintPrice({ ...glass, ...actual })).toBe(false);
  expect(venueDisplayMenuUpdates([{ ...glass, ...actual }])).toMatchObject([{ category: "other", drinkName: drinkLabel }]);
});

it.each(["ERDINGER ALCOHOL FREE (0.5% ABV)", "Adnams 0.5% Ghost ship", "BROOKLYN SPECIAL EFFECTS (0.4% ABV)"])(
  "keeps the printed strength on the low or no version of %s", (drinkLabel) => {
    const receipt = { category: "beer", drinkLabel, servingSize: "Bottle" };
    expect(normalizeSiteHarvestLedgerRow(receipt)).toEqual({ ...receipt, category: "alcohol-free" });
  },
);

it.each(["Pomona Is something brilliant happening? 10.5%", "Three Brothers Northern Pale Ale", "Fuggle Bunny - Orchard Gold", "Lucky 0.5% with 4% lager"])(
  "leaves the beer %s alone", (drinkLabel) => {
    expect(normalizeSiteHarvestLedgerRow({ category: "beer", drinkLabel }).category).toBe("beer");
  },
);
