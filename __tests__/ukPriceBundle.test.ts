// THE BUNDLE CARRIES EVERY PRICE WE HOLD, AND NOT EVERY ROW MAY BE PAINTED.
//
// A coverage answer that leaves the modelled figures out is not a coverage
// answer, so the bundle holds them. A pin that takes its colour from one would
// be a modelled price wearing the authority of an observed one, so the reader
// splits the two. These are the cases that hold that line.

import { expandUkPriceBundleRows } from "@/lib/ukPriceBundleStorage";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

import {
  UK_PRICE_BUNDLE_LANES,
  authoritativeBundleRows,
  bundlePricesForCategory,
  bundleRowSupersedes,
  bundleRowsByVenue,
  ukPriceBundleCollectKey,
  ukPriceBundleStorageRow,
  isUkPriceBundleLane,
  isValidUkPriceBundleRow,
  parseUkPriceBundleRows,
  strongestBundleRow,
  type UkPriceBundleRow,
} from "@/lib/ukPriceBundle";
import { defined } from "@/__tests__/helpers/defined";


const listed: UkPriceBundleRow = {
  venueId: "venue-uk-w1",
  name: "The Crown",
  category: "beer",
  priceGbp: 5.4,
  lane: "site-harvest",
  standing: "listed",
  sourceUrl: "https://thecrown.co.uk/drinks",
  publisher: "thecrown.co.uk",
  observedAt: "2026-09-01T00:00:00.000Z",
  basis: null,
  sampleSize: null,
};

const estimate: UkPriceBundleRow = {
  venueId: "venue-uk-w1",
  name: "The Crown",
  category: "beer",
  priceGbp: 6.1,
  lane: "estimate",
  standing: "estimate",
  sourceUrl: null,
  publisher: null,
  observedAt: "2026-09-03T00:00:00.000Z",
  basis: "regional_baseline:camden",
  sampleSize: 42,
};

describe("what a bundle row owes", () => {
  it("omits only null estimate placeholders from listed prices on disk", () => {
    const source = { ...listed, name: null, publisher: null, drinkLabel: "Lager", servingSize: "Pint" };
    const withBasis = { ...source, basis: "retained" };
    const withSample = { ...source, sampleSize: 3 };
    const rows = [source, estimate, withBasis, withSample];
    const raw = JSON.parse(JSON.stringify(rows.map(ukPriceBundleStorageRow)));
    expect(raw[0]).not.toHaveProperty("basis");
    expect(raw[0]).not.toHaveProperty("sampleSize");
    expect(raw[1]).toStrictEqual(estimate);
    expect(raw[2]).not.toHaveProperty("sampleSize");
    expect(raw[3]).not.toHaveProperty("basis");
    expect(parseUkPriceBundleRows(raw)).toStrictEqual(rows);
    expect(source).toMatchObject({ basis: null, sampleSize: null });
  });

  it("restores omitted estimate placeholders only on valid listed rows", () => {
    const full = { ...listed, drinkLabel: "Guinness", servingSize: "Half pint" };
    const wire = { ...full, basis: undefined, sampleSize: undefined };
    const raw = JSON.parse(JSON.stringify([wire, estimate, { ...wire, sourceUrl: null },
      { ...estimate, basis: undefined }, { ...estimate, sampleSize: undefined }]));
    expect(parseUkPriceBundleRows(raw)).toStrictEqual([full, estimate]);
  });

  it("retains otherwise valid prices with missing, invalid or future dates", () => {
    for (const observedAt of [undefined, "invalid", "2999-01-01"]) {
      const row = { ...listed, category: "wine", drinkLabel: "House wine", observedAt };
      expect(parseUkPriceBundleRows([row])[0]).toMatchObject({ priceGbp: 5.4, observedAt: observedAt ?? "" });
      expect(parseUkPriceBundleRows([{ ...row, sourceUrl: null }])).toEqual([]);
    }
  });
  it("takes a published row carrying its page and its day", () => {
    expect(isValidUkPriceBundleRow(listed)).toBe(true);
  });

  it("takes a London place only whole, inside London, on a listed base subtype row", () => {
    const placed = {
      ...listed,
      category: "soft-drink",
      drinkLabel: "Diet Coke",
      drinkSubtype: "soft-drink-diet-coke",
      lat: 51.4648,
      lng: -0.0337,
      londonBorough: "Lewisham",
    };
    expect(isValidUkPriceBundleRow(placed)).toBe(true);
    expect(isValidUkPriceBundleRow({ ...placed, londonBorough: undefined })).toBe(false);
    expect(isValidUkPriceBundleRow({ ...placed, lat: undefined })).toBe(false);
    expect(isValidUkPriceBundleRow({ ...placed, lat: 53.48, lng: -2.24 })).toBe(false);
    expect(isValidUkPriceBundleRow({ ...placed, venueId: "venue-abc123" })).toBe(false);
    expect(isValidUkPriceBundleRow({ ...placed, drinkSubtype: undefined })).toBe(false);
    expect(
      isValidUkPriceBundleRow({
        ...placed,
        lane: "estimate",
        standing: "estimate",
        sourceUrl: null,
        basis: "b",
        sampleSize: 5,
        operatorCount: 3,
      }),
    ).toBe(false);
  });

  it("accepts bounded explicit servings while preserving unknown volume", () => {
    expect(isValidUkPriceBundleRow({ ...listed, servingSize: "125ml" })).toBe(true);
    expect(isValidUkPriceBundleRow({ ...listed, servingSize: "Btl" })).toBe(true);
    expect(isValidUkPriceBundleRow({ ...listed, servingSize: "" })).toBe(false);
    expect(isValidUkPriceBundleRow({ ...listed, servingSize: "x".repeat(81) })).toBe(false);
    expect(isValidUkPriceBundleRow({ ...listed, servingSize: "\0" })).toBe(false);
    expect(isValidUkPriceBundleRow({ ...listed, servingSize: "125\0ml" })).toBe(false);
    expect(isValidUkPriceBundleRow({ ...listed, servingSize: "125ml\u007f" })).toBe(false);
    expect(parseUkPriceBundleRows([{ ...listed, servingSize: "125\0ml" }])).toEqual([]);
    expect(defined(parseUkPriceBundleRows([{ ...listed, servingSize: "Btl" }])[0]).servingSize).toBe("Btl");
    expect(defined(parseUkPriceBundleRows([listed])[0]).servingSize).toBeUndefined();
  });

  it("keeps same named wine servings in separate collect keys", () => {
    const row = { ...listed, category: "wine", drinkLabel: "House Chardonnay" };
    expect(ukPriceBundleCollectKey({ ...row, servingSize: "125ml" }))
      .not.toBe(ukPriceBundleCollectKey({ ...row, servingSize: "250ml" }));
    expect(ukPriceBundleCollectKey({ ...row, servingSize: "Btl" }))
      .not.toBe(ukPriceBundleCollectKey(row));
  });

  it("parses both unmeasured menu columns without merging their collect identities", () => {
    const first = { ...listed, category: "whisky", drinkLabel: "Evan Williams Black Label",
      servingSize: "unknown", priceColumn: 1, priceGbp: 5.4 };
    const second = { ...first, priceColumn: 2, priceGbp: 9.4 };
    expect(parseUkPriceBundleRows([first, second])).toEqual([first, second]);
    expect(ukPriceBundleCollectKey(first)).not.toBe(ukPriceBundleCollectKey(second));
    expect(parseUkPriceBundleRows([{ ...first, priceColumn: 0 }])).toEqual([]);
    expect(parseUkPriceBundleRows([{ ...first, servingSize: "25ml" }])).toEqual([]);
  });

  it("refuses a published row with no source, because nobody could check it", () => {
    expect(isValidUkPriceBundleRow({ ...listed, sourceUrl: null })).toBe(false);
    expect(isValidUkPriceBundleRow({ ...listed, sourceUrl: "not a url" })).toBe(false);
  });

  it("refuses any row with no day, because it is a claim about no particular night", () => {
    expect(isValidUkPriceBundleRow({ ...listed, observedAt: "" })).toBe(false);
    expect(isValidUkPriceBundleRow({ ...estimate, observedAt: "whenever" })).toBe(false);
  });

  it("refuses an estimate with no argument behind it", () => {
    expect(isValidUkPriceBundleRow({ ...estimate, basis: null })).toBe(false);
    expect(isValidUkPriceBundleRow({ ...estimate, sampleSize: 0 })).toBe(false);
  });

  it("asks an estimate for no URL, because nobody published it", () => {
    expect(isValidUkPriceBundleRow(estimate)).toBe(true);
  });

  it("drops a bad row rather than failing the whole read", () => {
    expect(parseUkPriceBundleRows([listed, { venueId: "" }, estimate])).toEqual([listed, estimate]);
    expect(parseUkPriceBundleRows("not an array")).toEqual([]);
  });

  it("names its lanes and nothing else", () => {
    expect(UK_PRICE_BUNDLE_LANES).toEqual(["site-harvest", "drink-price-update", "listing-site", "estimate"]);
    expect(isUkPriceBundleLane("guesswork")).toBe(false);
  });
});

describe("which rows a surface may treat as a fact", () => {
  it("withholds the North Westward Ho price without pint evidence from older bundles", () => {
    const withdrawn: UkPriceBundleRow = {
      venueId: "venue-mcr-y2sfka",
      name: "North Westward Ho",
      category: "beer",
      priceGbp: 2.1,
      lane: "site-harvest",
      standing: "listed",
      sourceUrl: "https://www.northwestwardho.co.uk/menu",
      publisher: "northwestwardho.co.uk",
      observedAt: "2026-09-04T14:07:10.622Z",
      basis: null,
      sampleSize: null,
      drinkLabel: "1/3",
    };
    const namedPint = { ...withdrawn, drinkLabel: "Pint of lager" };
    const controls: UkPriceBundleRow[] = [
      namedPint,
      { ...withdrawn, category: "wine" },
      { ...withdrawn, sourceUrl: "https://www.northwestwardho.co.uk/drinks" },
      { ...withdrawn, priceGbp: 3.15 },
      { ...withdrawn, lane: "drink-price-update" },
    ];
    const oldRows = [withdrawn, ...controls];
    expect(isValidUkPriceBundleRow(withdrawn)).toBe(true);
    expect(parseUkPriceBundleRows(oldRows)).toEqual(controls);
    expect(authoritativeBundleRows(oldRows)).toEqual(controls);
    expect(bundlePricesForCategory([withdrawn], "beer").listed).toBeNull();

    const otherPrice = { ...namedPint, priceGbp: 5.25 };
    expect(bundlePricesForCategory([withdrawn, otherPrice], "beer").listed).toMatchObject({
      priceGbp: 5.25,
      drinkLabel: "Pint of lager",
    });
  });

  it("withholds retained elderflower and raspberry soda claims misfiled as wine", () => {
    const ledger = readFileSync("data/uk_prices/site_harvest.jsonl", "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    const published = expandUkPriceBundleRows(JSON.parse(readFileSync("public/data/uk_prices/rows.json", "utf8"))) as UkPriceBundleRow[];
    const evidence = [
      ["https://www.spreadeaglewandsworth.co.uk/food-drinks/", 5.4, "Raspberry Elderflower, apple juice, Fever-Tree raspberry & orange blossom soda"],
      ["https://www.kingsarmsoxford.co.uk/food-drink/", 4.85, ".85 Elderflower & Raspberry Orange Blossom, Raspberry, Elderflower, Soda 88kcal"],
      ["https://www.owlandpussycatshoreditch.com/food-drink/", 5.5, "Elderflower & Raspberry Cooler Orange Blossom, Raspberry, Elderflower, and Soda"],
      ["https://www.windmillclapham.co.uk/food-drink/", 5.4, ".40 Elderflower & Raspberry Orange Blossom, Raspberry, Elderflower, Soda 88kcal"],
      ["https://www.tellersarmsfarnham.co.uk/food-drinks/", 5.15, ".15 Elderflower & Raspberry Orange Blossom, Raspberry, Elderflower, Soda 88kcal"],
      ["https://www.groveexmouth.co.uk/food-drink/", 4.85, ".85 Elderflower & Raspberry Orange Blossom, Raspberry, Elderflower, Soda 88kcal"],
      ["https://www.whitehart-ford.com/food-drink/", 4.6, "60 Elderflower & Raspberry Orange Blossom, Raspberry, Elderflower, Soda 88 kcal"],
      ["https://www.almawandsworth.com/food-drink/", 5.4, "Elderflower & Raspberry Orange blossom, elderflower, raspberry, soda / 88 Kcal"],
      ["https://www.thebullditchling.com/food-drink/", 5.15, ".15 Elderflower & Raspberry Orange Blossom, Raspberry, Elderflower, Soda 88kcal"],
      ["https://www.thedukeofwellingtonpub.com/food-and-drinks?menu=spritz", 4, "om, Raspberry, Elderflower, Soda 88kcal Light & Sparkling (AF) Raspberry & Rose"],
      ["https://www.cockandbottlew11.com/food-drink?menu=spritz-menu", 4.45, "om, Raspberry, Elderflower, Soda 88kcal Light & Sparkling (AF) Raspberry & Rose"],
      ["https://www.orangetreerichmond.co.uk/food-drink/", 5.35, ".35 Elderflower & Raspberry Orange Blossom, Raspberry, Elderflower, Soda 88kcal"],
      ["https://www.theprideofpaddington.co.uk/food-drink/", 3.95, "50 Elderflower & Raspberry Cooler Orange Blossom, Raspbberry, Elderflower, Soda"],
    ] as const;
    for (const [sourceUrl, priceGbp, drinkLabel] of evidence) {
      const source = ledger.find((row) => row.sourceUrl === sourceUrl && row.category === "wine" && row.priceGbp === priceGbp && row.drinkLabel === drinkLabel);
      expect(source).toBeDefined();
      const row: UkPriceBundleRow = { ...listed, sourceUrl, category: "wine", priceGbp, drinkLabel };
      expect(authoritativeBundleRows([row])).toEqual([]);
      expect(parseUkPriceBundleRows([row])).toEqual([]);
      expect(bundlePricesForCategory([row], "wine").listed).toBeNull();
      expect(published.some((item) => item.lane === "site-harvest" && item.sourceUrl === sourceUrl && item.category === "wine" && item.priceGbp === priceGbp && item.drinkLabel === drinkLabel)).toBe(false);
    }
    const genuine = { ...listed, sourceUrl: evidence[0][0], category: "wine", drinkLabel: "House Chardonnay", priceGbp: 5.4 };
    expect(authoritativeBundleRows([genuine])).toEqual([genuine]);
  });

  it("withholds the six source-ledger rows whose printed drinks contradict their category", () => {
    const ledger = readFileSync("data/uk_prices/site_harvest.jsonl", "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    const published = expandUkPriceBundleRows(JSON.parse(readFileSync("public/data/uk_prices/rows.json", "utf8"))) as UkPriceBundleRow[];
    const evidence = [
      ["https://www.theploughstjohnshill.co.uk/the-bar/", "gin", 9, "0% Tropical Negroni Three Spirit Livener, Lyres Italian Spritz, Tanqueray 0.0%"],
      ["https://www.theploughstjohnshill.co.uk/the-bar/", "shot", 12, "1.50 Picante Spritz Altos Plata tequila, Beesou honey, green chilli, lime, soda"],
      ["https://www.theploughstjohnshill.co.uk/the-bar/", "whisky", 10, "ary Absolut Tabasco Vodka, Tomato Juice, Worcestershire Sauce, Spices, Rosemary"],
      ["https://www.theploughstjohnshill.co.uk/the-bar/", "wine", 5.35, "Pineapple & Yuzu Pineapple, coconut, apple, yuzu, soda 86kcal"],
      ["https://www.theguardhousewoolwich.co.uk/food-and-drink/", "cocktail", 8, "Berry Hugo 0.0% Three Spirit Livener 0.0%, Watermelon, Elderflower, Soda 93kcal"],
      ["https://georgeanddragonacton.co.uk/drinks-menu", "wine", 3, "Frobishers Juice (250ml)"],
    ] as const;
    for (const [sourceUrl, category, priceGbp, drinkLabel] of evidence) {
      const source = ledger.find((row) => row.sourceUrl === sourceUrl && row.category === category && row.priceGbp === priceGbp && row.drinkLabel === drinkLabel);
      expect(source).toBeDefined();
      const row: UkPriceBundleRow = {
        ...listed,
        sourceUrl,
        category,
        priceGbp,
        drinkLabel,
      };
      expect(authoritativeBundleRows([row])).toEqual([]);
      expect(parseUkPriceBundleRows([row])).toEqual([]);
      expect(bundlePricesForCategory([row], category).listed).toBeNull();
      expect(published.some((item) => item.lane === "site-harvest" && item.sourceUrl === sourceUrl && item.category === category && item.priceGbp === priceGbp && item.drinkLabel === drinkLabel)).toBe(false);
    }
    const valid = { ...listed, category: "wine", drinkLabel: "House red wine 175ml", priceGbp: 7.5 };
    expect(authoritativeBundleRows([valid])).toEqual([valid]);
  });

  it("keeps the Talbot's listed pint when an older bundle also carries its half as a pint", () => {
    const half = { ...listed, sourceUrl: "https://www.thetalbotbrockley.co.uk/s/Drinks-Menu.pdf",
      priceGbp: 2.9, observedAt: "2026-09-21T18:28:49.904Z" };
    const pint = { ...half, drinkLabel: "Brockley Brewery Guest Ale", servingSize: "pint", priceGbp: 5.5 };
    expect(bundlePricesForCategory([half, pint], "beer").listed?.priceGbp).toBe(5.5);
    expect(parseUkPriceBundleRows([half, pint])).toEqual([pint]);
  });

  it.each([
    ["https://www.gravitywellbrewing.co.uk/collections/beer-for-national-delivery", "2026-09-04T13:46:59.496Z", 4.1],
    ["https://www.brinkburnbrewery.co.uk/collections/all-our-beer", "2026-09-04T14:14:45.205Z", 4.5],
    ["https://nordbottleshop.co.uk/collections/beer", "2026-09-04T14:15:14.155Z", 4],
    ["https://cloudwaterbrew.co/collections/cloudwater-barrel-project-programme", "2026-09-04T13:42:26.910Z", 11],
    ["https://fullcirclebrew.co.uk/collections/all-craft-beers", "2026-09-04T14:14:40.306Z", 3.65],
    ["http://jollycoopers.co.uk/beerfestival", "2026-09-21T18:18:09.102Z", 6],
  ] as const)("keeps the reviewed shop or festival price at %s out of ordinary pints", (sourceUrl, observedAt, priceGbp) => {
    const row = { ...listed, sourceUrl, observedAt, priceGbp };
    expect(parseUkPriceBundleRows([row])).toEqual([]);
    expect(authoritativeBundleRows([row])).toEqual([]);
    expect(bundlePricesForCategory([row, estimate], "beer")).toMatchObject({ listed: null, estimate: { priceGbp: 6.1, sampleSize: 42, basis: estimate.basis } });
    const controls = [
      { ...row, observedAt: "2026-12-16T12:00:00Z" },
      { ...row, drinkLabel: "House Bitter", servingSize: "Pint" },
      { ...row, sourceUrl: "https://example.org/taproom" },
    ];
    expect(parseUkPriceBundleRows(controls)).toEqual(controls);
  });

  it.each([
    ["https://www.geordiestar.co.uk/s/sports-bar-newcastle-cocktail-menu.pdf", "2026-09-04T17:44:52.744Z", 3.5, "soft-drink", 7],
    ["https://www.granvilleshouse.co.uk/s/Granvilles_Menu_Aug_2025.pdf", "2026-09-04T17:41:54.473Z", 8, "rum", 8],
    ["http://www.nauticusbar.co.uk/i/pdf/Nauticus_Menu_Vol5.pdf", "2026-09-04T17:46:33.808Z", 8, "whisky", 8],
  ] as const)("rejects only the reviewed offer and ingredient readings at %s", (sourceUrl, observedAt, priceGbp, category, amount) => {
    const beer = { ...listed, sourceUrl, observedAt, priceGbp };
    const ingredient = { ...beer, category, priceGbp: amount };
    const controls = [
      { ...beer, drinkLabel: "House Ale", servingSize: "Pint" },
      { ...beer, observedAt: "2026-12-17T01:00:00Z" },
      { ...ingredient, priceGbp: amount + 1 },
      { ...ingredient, drinkLabel: "Named drink" },
    ];
    const rows = [beer, ingredient, ...controls];
    expect(parseUkPriceBundleRows(rows)).toEqual(controls);
    expect(authoritativeBundleRows(rows)).toEqual(controls);
  });

  it("holds only the two Salisbury pub listings that match its alcohol-free taps", () => {
    const guinness: UkPriceBundleRow = {
      ...listed,
      venueId: "venue-19svw63",
      name: "The Salisbury",
      lane: "listing-site",
      publisher: "PubWatch UK",
      sourceUrl: "https://pubwatchuk.co.uk/london/venue/london--the-salisbury--w223934463",
      servingSize: "Pint",
      observedAt: "2026-11-02",
      drinkLabel: "Guinness",
      priceGbp: 6.1,
    };
    const lager = { ...guinness, drinkLabel: "Lager", priceGbp: 5.95, observedAt: "2026-08-05" };
    const controls: UkPriceBundleRow[] = [
      { ...guinness, observedAt: "2026-12-16" },
      { ...guinness, priceGbp: 6.2 },
      { ...lager, sourceUrl: "https://example.org/drinks" },
      { ...lager, servingSize: "Half pint" },
      { ...lager, category: "alcohol-free", drinkLabel: "Nirvana Pils 0.5%" },
    ];
    expect(parseUkPriceBundleRows([guinness, lager, ...controls])).toEqual(controls);
    expect(authoritativeBundleRows([guinness, lager])).toEqual([]);
    expect(bundlePricesForCategory([guinness, lager], "beer").listed).toBeNull();
  });

  it("keeps the named glass and drops separators and isolated strengths from harvested menus", () => {
    const wine = { ...listed, category: "wine", priceGbp: 6, drinkLabel: "Arena Negra Merlot", servingSize: "125ml" };
    const fragments = ["13.0% (", "13% (", "11.0% (", "/", "¬"].map((drinkLabel) => ({ ...listed, category: "wine", drinkLabel }));
    const drinks = [wine, { ...listed, drinkLabel: "80/-" }, { ...listed, drinkLabel: "0.5% Lucky Saint" }];
    expect(parseUkPriceBundleRows([...fragments, ...drinks])).toEqual(drinks);
    expect(authoritativeBundleRows([...fragments, ...drinks])).toEqual(drinks);
    expect(bundlePricesForCategory(fragments, "wine").listed).toBeNull();
  });

  it("withholds a price whose label opens on the pence an older reader cut from it", () => {
    const truncated: UkPriceBundleRow = {
      ...listed,
      venueId: "venue-1embrnu",
      name: "The Black Lion",
      priceGbp: 3,
      sourceUrl: "https://blacklionkilburn.co.uk/drink-menu/",
      drinkLabel: ".2 0.5% UK ROTHAUS PILSNER",
    };
    const controls: UkPriceBundleRow[] = [
      { ...truncated, priceGbp: 6.5, drinkLabel: "ROTHAUS PILSNER" },
      { ...truncated, drinkLabel: "0.5% Lucky Saint" },
    ];
    expect(authoritativeBundleRows([truncated, ...controls])).toEqual(controls);
    expect(parseUkPriceBundleRows([truncated, ...controls])).toEqual(controls);
    expect(bundlePricesForCategory([truncated], "beer").listed).toBeNull();

    const published = parseUkPriceBundleRows(JSON.parse(readFileSync("public/data/uk_prices/rows.json", "utf8")));
    expect(published.filter((row) => /^\.\d/.test(row.drinkLabel ?? ""))).toEqual([]);
    // The same reading cut its £3.80 rum and bourbon to £3, under labels that kept no pence.
    expect(published.filter((row) => row.venueId === "venue-1embrnu" && row.priceGbp === 3)).toEqual([]);
  });

  it("withholds cocktail descriptions filed as beer", () => {
    const invalid: UkPriceBundleRow[] = [
      { ...listed, drinkLabel: "BELFAST COFFEE Bán Poitín, Cold Brew Coffee, Cream, Demerara, Nutmeg" },
      { ...listed, drinkLabel: "Morgan Spiced, Sugar Syrup, Strawberry purée, Fresh Lime blended with Ice" },
    ];
    const drinks: UkPriceBundleRow[] = [
      { ...listed, drinkLabel: "Hogs Back TEA" },
      { ...listed, drinkLabel: "Coffee Stout" },
      { ...listed, drinkLabel: "Strawberry Sour Ale" },
    ];
    expect(parseUkPriceBundleRows([...invalid, ...drinks])).toEqual(drinks);
  });

  it("withholds a dish the harvest filed as a drink, but not a drink that prints its calories", () => {
    const coachAndHorses = { ...listed, sourceUrl: "https://www.the-coach-and-horses.co.uk/food-and-drink/" };
    const dishes: UkPriceBundleRow[] = [
      { ...coachAndHorses, priceGbp: 11, drinkLabel: "Fish Finger haddock, tartare sauce, lettuce 726Kcal" },
      { ...coachAndHorses, category: "cocktail", priceGbp: 6.5, drinkLabel: "Bubble and Squeak sour cream (vg) 592Kcl" },
      { ...listed, category: "cocktail", priceGbp: 5, drinkLabel: "Crispy \"Bang Bang\" Cauliflower Bites (vg) 254kcal" },
      { ...listed, category: "cocktail", priceGbp: 6, drinkLabel: "Crispy Crushed New Potatoes (vg, gf) chive creme fraiche 139 kcal" },
      { ...listed, category: "coffee", priceGbp: 6, drinkLabel: "Croutons, Ceasar Dressing 391 kcal Desserts Affogato" },
      { ...listed, priceGbp: 10.95, drinkLabel: "95 Sandwiches S e r v e d 12 – 4 pm Snowdonia Mature Cheddar & Sweet Pickle (V)" },
      { ...listed, category: "cocktail", priceGbp: 5, drinkLabel: "Sourdough, evoo, black truffle balsamic" },
    ];
    const drinks: UkPriceBundleRow[] = [
      { ...listed, category: "soft-drink", priceGbp: 4.25, drinkLabel: "Fever-Tree Sicilian Lemonade 96kcal" },
      { ...listed, category: "cocktail", priceGbp: 7.5, drinkLabel: "Berry Hugo 0.0% Three Spirit Livener 0.0%, Watermelon, Elderflower, Soda 93kcal" },
      { ...listed, category: "shot", priceGbp: 4, drinkLabel: "Dead Man's Fingers Raspberry Rum Cream" },
      { ...listed, priceGbp: 6.2, drinkLabel: "Slug & Lettuce House Lager" },
      { ...listed, drinkLabel: "Sandwich Bay IPA" },
      { ...listed, drinkLabel: "Sourdough Pale Ale" },
    ];
    expect(parseUkPriceBundleRows([...dishes, ...drinks])).toEqual(drinks);
    expect(authoritativeBundleRows([...dishes, ...drinks])).toEqual(drinks);

    const published = parseUkPriceBundleRows(JSON.parse(readFileSync("public/data/uk_prices/rows.json", "utf8")));
    expect(published.filter((row) => row.sourceUrl === coachAndHorses.sourceUrl && row.category === "beer" && row.priceGbp === 11)).toEqual([]);
  });

  it("lists Venue 5's draught pint, not the bottles its menu prints below it", () => {
    const published = expandUkPriceBundleRows(JSON.parse(readFileSync("public/data/uk_prices/rows.json", "utf8"))) as UkPriceBundleRow[];
    const venue = published.filter((row) => row.sourceUrl === "https://venue5.com/drinks-menu/");
    // "Bottle Beer" heads Peroni, Budweiser, Corona and Desperados at £4.95;
    // the draught list above it runs from Guinness at £5.75 to £6.20.
    expect(venue.some((row) => row.category === "beer" && row.priceGbp === 4.95)).toBe(false);
    expect(bundlePricesForCategory(venue, "beer").listed?.priceGbp).toBe(5.75);
  });

  it("models an estimate only under a pub's current id, never one the alias map retired", () => {
    const published = expandUkPriceBundleRows(JSON.parse(readFileSync("public/data/uk_prices/rows.json", "utf8"))) as UkPriceBundleRow[];
    const retired = JSON.parse(readFileSync("public/data/venue_id_aliases.json", "utf8")).aliases;
    const estimates = published.filter((row) => row.lane === "estimate");
    expect(estimates.length).toBeGreaterThan(30_000);
    expect(estimates.filter((row) => Object.hasOwn(retired, row.venueId)).map((row) => row.venueId)).toEqual([]);
  });

  it("hands an authority lane the published rows and never the modelled ones", () => {
    expect(authoritativeBundleRows([listed, estimate])).toEqual([listed]);
  });

  it("lets a harvested listing beat an estimate for the same pub and drink", () => {
    const decision = strongestBundleRow([estimate, listed]);
    expect(decision.standing).toBe("listed");
    expect(decision.priceGbp).toBe(5.4);
    expect(decision.sourceUrl).toBe("https://thecrown.co.uk/drinks");
  });

  it("keeps an old listing ahead of the estimate", () => {
    const old = { ...listed, observedAt: "2024-01-01T00:00:00.000Z" };
    const decision = strongestBundleRow([old, estimate]);
    expect(decision.standing).toBe("listed");
    expect(decision.priceGbp).toBe(5.4);
  });

  it("groups rows by the pub they are about", () => {
    const other = { ...listed, venueId: "venue-uk-w2" };
    expect([...bundleRowsByVenue([listed, estimate, other]).keys()]).toEqual([
      "venue-uk-w1",
      "venue-uk-w2",
    ]);
  });
});

// A CRAWL RUNS AGAIN, and the second answer is about tonight while the first is
// about the night it was taken. Cheapest-wins across two readings publishes the
// stale figure and dates it to the day it was cheap.
describe("which of two readings of the same pub and drink the bundle keeps", () => {
  const reading = (observedAt: string, priceGbp: number): UkPriceBundleRow => ({
    ...listed,
    observedAt,
    priceGbp,
  });

  it("takes the first row it is offered", () => {
    expect(bundleRowSupersedes(reading("2026-09-01T00:00:00.000Z", 5.4), undefined)).toBe(true);
  });

  it("lets a later reading raise the price", () => {
    const held = reading("2026-09-01T00:00:00.000Z", 5.4);
    expect(bundleRowSupersedes(reading("2026-09-04T00:00:00.000Z", 6.2), held)).toBe(true);
  });

  it("keeps the later reading when an earlier one is offered again", () => {
    const held = reading("2026-09-04T00:00:00.000Z", 6.2);
    expect(bundleRowSupersedes(reading("2026-09-01T00:00:00.000Z", 5.4), held)).toBe(false);
  });

  it("orders fractional seconds and ties equivalent timestamps by price", () => {
    const older = reading("2026-01-01T00:00:00Z", 8);
    const newer = reading("2026-01-01T00:00:00.500Z", 5);
    expect(bundleRowSupersedes(newer, older)).toBe(true);
    expect(bundleRowSupersedes(older, newer)).toBe(false);
    const sameInstant = reading("2026-01-01T01:00:00+01:00", 5);
    expect(bundleRowSupersedes(older, sameInstant)).toBe(true);
    expect(bundleRowSupersedes(sameInstant, older)).toBe(false);
  });

  it("keeps the dearer of two lines for one drink in ONE reading", () => {
    const held = reading("2026-09-04T00:00:00.000Z", 6.2);
    expect(bundleRowSupersedes(reading("2026-09-04T00:00:00.000Z", 7.1), held)).toBe(true);
    expect(bundleRowSupersedes(reading("2026-09-04T00:00:00.000Z", 5.4), held)).toBe(false);
  });

  it("uses the dearer price when both observation dates are uncertain", () => {
    const cheap = reading("", 5);
    const dear = reading("invalid", 8);
    expect(bundleRowSupersedes(dear, cheap)).toBe(true);
    expect(bundleRowSupersedes(cheap, dear)).toBe(false);
    const valid = reading("2020-01-01T00:00:00.000Z", 8);
    const future = reading("2999-01-01T00:00:00.000Z", 5);
    expect(bundleRowSupersedes(future, valid)).toBe(false);
    expect(bundleRowSupersedes(valid, future)).toBe(true);
  });
});
// THE READ SIDE PICKS WHAT THE BUILD SIDE KEEPS. While the bundle holds one row
// per pub, drink and lane, cheapest-wins on the way out reaches the same figure
// the builder stored. The day a SECOND listed lane lands for one pub, it stops
// doing that: a stale harvest that happens to be cheaper is quoted over the
// reviewed publish that superseded it, and dated to the night it was cheap.
describe("which price a reader is handed for one pub and one drink", () => {
  const listedRow = (observedAt: string, priceGbp: number): UkPriceBundleRow => ({
    ...listed,
    observedAt,
    priceGbp,
  });

  it("keeps valid listings and estimates when later observations are invalid", () => {
    const validListed = listedRow("2020-01-01T00:00:00.000Z", 5.4);
    const validEstimate = { ...estimate, observedAt: "2020-01-01T00:00:00.000Z" };
    for (const observedAt of ["2999-01-01T00:00:00.000Z", "invalid"]) {
      const rows = [validListed, validEstimate, { ...validListed, observedAt, priceGbp: 9 },
        { ...validEstimate, observedAt, priceGbp: 10 }];
      for (const order of [rows, [...rows].reverse()]) {
        expect(bundlePricesForCategory(order, "beer")).toMatchObject({
          listed: { priceGbp: 5.4 }, estimate: { priceGbp: 6.1 },
        });
        expect(strongestBundleRow(order)).toMatchObject({ standing: "listed", priceGbp: 5.4 });
      }
    }
  });

  it("hands the reader the freshest listing, not the cheapest of two dates", () => {
    const stale = listedRow("2026-06-01T00:00:00.000Z", 4.8);
    const fresh = { ...listedRow("2026-09-01T00:00:00.000Z", 6.2), lane: "drink-price-update" as const };
    const picked = bundlePricesForCategory([stale, fresh], "beer");
    expect(picked.listed?.priceGbp).toBe(6.2);
    expect(picked.listed?.observedAt).toBe("2026-09-01T00:00:00.000Z");
  });

  it("keeps the publisher with the selected price, URL and read date", () => {
    const stale = { ...listedRow("2026-06-01T00:00:00.000Z", 4.8), publisher: "Older publisher" };
    const fresh = { ...listedRow("2026-09-01T00:00:00.000Z", 6.2), publisher: "Small Beer", sourceUrl: "https://www.smallbeern8.co.uk/drinks" };
    expect(bundlePricesForCategory([stale, fresh], "beer").listed).toMatchObject({
      priceGbp: 6.2,
      publisher: "Small Beer",
      sourceUrl: "https://www.smallbeern8.co.uk/drinks",
      observedAt: "2026-09-01T00:00:00.000Z",
    });
  });

  it("gives a pub's beer figure only from a pint, never a half, a mixer or a bottle", () => {
    const published = parseUkPriceBundleRows(JSON.parse(readFileSync("public/data/uk_prices/rows.json", "utf8")));
    const tonicHalf = { ...listed, priceGbp: 2.6, drinkLabel: "~ 1/2 pint Tonic, Slim Tonic, Ginger Ale / Beer" };
    const bottle = defined(published.find((row) => row.drinkLabel === "Efes (33cl)"));
    const pint = defined(published.find((row) => row.drinkLabel === "White Eagle Lager" && row.servingSize === "pint"));
    // One reading of one pub. The lager half is Lore of the Land's printed line.
    const reading = { venueId: tonicHalf.venueId, sourceUrl: tonicHalf.sourceUrl, publisher: tonicHalf.publisher, observedAt: tonicHalf.observedAt };
    const lagerHalf = { ...tonicHalf, priceGbp: 4.05, drinkLabel: "Paulaner Lager Helles 4.9% 1/2 Pint" };
    const servedHalf = { ...tonicHalf, priceGbp: 3.1, drinkLabel: "Camden Hells", servingSize: "half pint" };
    const notPints = [tonicHalf, lagerHalf, servedHalf, { ...bottle, ...reading }];
    const rows = [...notPints, { ...pint, ...reading }];
    for (const order of [rows, [...rows].reverse()]) {
      expect(bundlePricesForCategory(order, "beer").listed).toMatchObject({
        priceGbp: 5.9, drinkLabel: "White Eagle Lager", servingSize: "pint",
      });
    }
    expect(bundlePricesForCategory(notPints, "beer").listed).toBeNull();
    expect(bundlePricesForCategory([...notPints, estimate], "beer")).toMatchObject({
      listed: null, estimate: { priceGbp: estimate.priceGbp },
    });
    const wine = { ...servedHalf, category: "wine", drinkLabel: "House red", servingSize: "175ml" };
    expect(bundlePricesForCategory([wine], "wine").listed).toMatchObject({ drinkLabel: "House red", servingSize: "175ml" });
  });

  it("withholds spirits filed as beer and the Hand in Hand lager filed as a soft drink", () => {
    const published = parseUkPriceBundleRows(JSON.parse(readFileSync("public/data/uk_prices/rows.json", "utf8")));
    expect(published.some((row) => row.venueId === "venue-1pfypco" && row.category === "soft-drink" &&
      row.drinkLabel === "Corona 4.5% Mexico")).toBe(false);
    const beer = (venueId: string) => published.filter((row) => row.venueId === venueId && row.category === "beer" && row.standing === "listed");
    // The Bull's Head printed a £12 Negroni, and The Bell Inn a £2.20 Baby Guinness shot.
    expect(beer("venue-ege2qq")).toEqual([]);
    // The same pub now has separately listed, explicitly measured beers.
    const bell = beer("venue-uk-w343053676");
    expect(bell.some((row) => row.priceGbp === 2.2 || /baby guinness/i.test(row.drinkLabel ?? ""))).toBe(false);
    expect(bell).toContainEqual(expect.objectContaining({
      publisher: "WhoozGot", sourceUrl: "https://whoozgot.com/venue/the-bell-inn",
      drinkLabel: "Budweiser", servingSize: "Pint", priceGbp: 3,
    }));
  });

  it("takes the cheapest DIFFERENT drink of one reading, and the dearer line of one drink", () => {
    const dear = listedRow("2026-09-01T00:00:00.000Z", 6.2);
    const cheapDuplicate = listedRow("2026-09-01T00:00:00.000Z", 5.4);
    const otherDrink = { ...listedRow("2026-09-01T00:00:00.000Z", 5.9), drinkLabel: "Other Lager" };
    for (const rows of [[dear, cheapDuplicate, otherDrink], [otherDrink, cheapDuplicate, dear]]) {
      expect(bundlePricesForCategory(rows, "beer").listed?.priceGbp).toBe(5.9);
    }
    expect(bundlePricesForCategory([cheapDuplicate, dear], "beer").listed?.priceGbp).toBe(6.2);
  });

  it("agrees with the build side row for row", () => {
    const rows = [
      listedRow("2026-06-01T00:00:00.000Z", 4.8),
      listedRow("2026-09-01T00:00:00.000Z", 6.2),
      listedRow("2026-09-01T00:00:00.000Z", 5.9),
    ];
    const kept = rows.reduce<UkPriceBundleRow | undefined>(
      (held, row) => (bundleRowSupersedes(row, held) ? row : held),
      undefined,
    );
    expect(bundlePricesForCategory(rows, "beer").listed?.priceGbp).toBe(kept?.priceGbp);
  });

  it("gathers a listing and an estimate apart, and re-decides neither", () => {
    const picked = bundlePricesForCategory([estimate, listed], "beer");
    expect(picked.listed?.priceGbp).toBe(5.4);
    expect(picked.estimate?.priceGbp).toBe(6.1);
    expect(picked.estimate?.basis).toBe("regional_baseline:camden");
    expect(strongestBundleRow([estimate, listed]).standing).toBe("listed");
  });

  it("keeps the freshest estimate beside a listing, never the cheaper stale one", () => {
    const stale = { ...estimate, observedAt: "2026-01-01T00:00:00.000Z", priceGbp: 4.2 };
    const picked = bundlePricesForCategory([stale, estimate, listed], "beer");
    expect(picked.estimate?.priceGbp).toBe(6.1);
    expect(picked.estimate?.computedAt).toBe("2026-09-03T00:00:00.000Z");
    expect(picked.listed?.priceGbp).toBe(5.4);
  });

  it("reads only the drink it was asked about", () => {
    const wine = { ...listedRow("2026-09-02T00:00:00.000Z", 9.5), category: "wine" };
    const picked = bundlePricesForCategory([wine, listed], "beer");
    expect(picked.listed?.priceGbp).toBe(5.4);
    expect(bundlePricesForCategory([wine], "beer").listed).toBeNull();
  });
});

it("preserves older differently named prices when a later menu extract omits them", () => {
  const bundle = expandUkPriceBundleRows(JSON.parse(readFileSync("public/data/uk_prices/rows.json", "utf8"))) as UkPriceBundleRow[];
  const pageRows = bundle.filter((row) => row.lane === "site-harvest" &&
    row.sourceUrl === "https://www.smallbeern8.co.uk/drinks");
  expect(pageRows).toContainEqual(expect.objectContaining({
    category: "cocktail", priceGbp: 10, observedAt: "2026-09-21T18:58:02.492Z",
  }));
  expect(pageRows).toContainEqual(expect.objectContaining({
    category: "beer", priceGbp: 5, drinkLabel: "Session IPA , 4.0%, Two by Two (Newcastle)",
  }));
});

it("withdraws the Pressure Drop online-shop row without discarding other drinks", () => {
  const shop = { ...listed, lane: "site-harvest" as const, category: "beer" as const, sourceUrl: "https://pressuredropbrewing.co.uk/collections/beers", priceGbp: 3.85, drinkLabel: "Pale Fire 4.8% Pale Ale Pale Fire 4.8% Pale Ale" };
  const another = { ...shop, priceGbp: 6, drinkLabel: "Other beer" };
  expect(authoritativeBundleRows([shop, another])).toEqual([another]);
});

it("keeps the Fordwich Arms sample drinks out of ordinary prices and preserves other readings", () => {
  const sample = {
    ...listed, venueId: "venue-uk-w188821488", name: "Fordwich Arms", priceGbp: 15, servingSize: "Not stated",
    sourceUrl: "https://fordwicharms.co.uk/", publisher: "fordwicharms.co.uk", observedAt: "2026-12-19T15:49:00.163Z",
  };
  for (const [drinkLabel, category] of [
    ["2021 Fordwich Arms Reserve", "other"], ["Whiskey Apple", "cocktail"], ["Lemon Drop", "cocktail"],
  ] as const) {
    const quote = { ...sample, drinkLabel, category };
    expect(authoritativeBundleRows([quote])).toEqual([]);
    expect(bundlePricesForCategory([quote], category).listed).toBeNull();
    for (const change of [
      { priceGbp: 14 }, { sourceUrl: "https://fordwicharms.co.uk/drinks/" }, { observedAt: "2026-12-20" },
      { servingSize: "125ml" }, { drinkLabel: "A different drink" }, { venueId: "another-pub" },
    ]) {
      const independent = { ...quote, ...change };
      expect(authoritativeBundleRows([quote, independent])).toEqual([independent]);
    }
  }
});
