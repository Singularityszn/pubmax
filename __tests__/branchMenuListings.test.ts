import { describe, expect, it } from "vitest";
import { branchMenuRows } from "@/lib/harvest/branchMenuListings";
import { directoryMenuIndex } from "@/lib/harvest/directoryListings";
import { listingBundleDrinkFields } from "@/lib/bundleDrinkFields";
import { addListingSiteRows } from "../scripts/build_uk_price_bundle.mjs";
import { beerBoardServings, ownReadingDays, ownReadingKey } from "../scripts/lib/ownReadings.mjs";
import { authoritativeBundleRows, bundleRowSupersedes, isValidUkPriceBundleRow, type UkPriceBundleRow } from "@/lib/ukPriceBundle";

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
  it("keeps a complete Spooners package with its own branch price and date", () => {
    const item = { drinkLabel: "BuzzBallz Berry cherry limeade", category: "cocktail", printedPortion: "Standard", servingSize: "Not stated" };
    const receipt = { ...branch, prices: [0, 500] };
    const evidence = { label: item.drinkLabel, description: "13.5% ABV 200ml can, 2.7 units", prices: { 3: 500 } };
    const full = { ...pack, products: [item], branches: [receipt], standardPackages: { 0: evidence } };
    expect(branchMenuRows(full, id)[0]).toMatchObject({
      drinkLabel: item.drinkLabel, servingSize: "200ml can", priceGbp: 5, observedAt: branch.observedAt,
      sourceUrl: "https://chneau.github.io/spooners/?venue=3",
    });
    for (const other of [{ ...receipt, venueRef: 4 }, { ...receipt, prices: [0, 510] }]) {
      expect(branchMenuRows({ ...full, branches: [other] }, id)[0]?.servingSize).toBe("Not stated");
    }
    for (const product of [{ ...item, printedPortion: "Half pint", servingSize: "Half pint" }, { ...item, servingSize: "Bottle" }]) {
      expect(branchMenuRows({ ...full, products: [product] }, id)[0]?.servingSize).toBe(product.servingSize);
    }
  });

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

  it("only supplements a rotating board at that pub, with distinct beer and serving pairs", () => {
    const venueId = branch.venueId;
    const board: UkPriceBundleRow = {
      ...product, venueId, name: branch.venueName, standing: "listed", lane: "site-harvest",
      publisher: "realalefinder.com", basis: null, sampleSize: null, observedAt: "2026-12-16", priceGbp: 2.19,
      sourceUrl: "https://www.realalefinder.com/beerboard/?pub-name", drinkLabel: "Mad Squirrel Sumo",
    };
    const rows = branchMenuRows(pack, id);
    const [fact] = rows;
    function build(held: UkPriceBundleRow[], curated = new Map<string, string>()) {
      const out: UkPriceBundleRow[] = [];
      addListingSiteRows([
        { listing: { sourceId: id, publisher: pack.source }, rows: [
          ...rows,
          { ...fact, drinkLabel: "Mad Squirrel $umo" },
          { ...fact, drinkLabel: "Mad Squirrel - Sumo" },
          { ...fact, drinkLabel: "Mad Squirrel $umo", servingSize: "Half pint" },
        ] },
      ], {
        owners: new Map(), servedRefs: new Set(), baselineDays: ownReadingDays(held, curated),
        beerBoards: beerBoardServings(held, curated),
        report: { droppedRefusedHost: 0, droppedUnresolvedVenue: 0, droppedOlderThanOnRecord: 0 },
        push: row => out.push(row),
      });
      return out;
    }
    const extras = build([board]);
    expect(extras.map(row => [row.drinkLabel, row.servingSize, row.menuOnly])).toEqual([
      ["Guinness", "Pint", true], ["Mad Squirrel $umo", "Half pint", true],
    ]);
    expect(extras.every(isValidUkPriceBundleRow)).toBe(true);
    expect(authoritativeBundleRows(extras)).toEqual([]);
    const regular = { ...extras[0]!, menuOnly: undefined, observedAt: "2026-10-25", priceGbp: 4.25 };
    expect(bundleRowSupersedes(extras[0]!, regular)).toBe(false);
    expect(bundleRowSupersedes(regular, extras[0])).toBe(true);
    const own = { ...board, publisher: "Example pub", sourceUrl: "https://example.com/menu" };
    for (const held of [[own], [board, own], [own, board], [{ ...board, drinkLabel: "" }]]) {
      expect(build(held)).toEqual([]);
    }
    expect(build([board], new Map([[ownReadingKey(venueId, "beer"), board.observedAt]]))).toEqual([]);
    expect(build([{ ...board, venueId: "venue-next-door" }]).every(row => !row.menuOnly)).toBe(true);
    for (const mutation of [
      { publisher: "Guinness Index" }, { category: "wine" }, { servingSize: "" },
      { sourceUrl: "https://chneau.github.io/spooners/" }, { sourceUrl: own.sourceUrl },
    ]) expect(isValidUkPriceBundleRow({ ...extras[0], ...mutation })).toBe(false);
  });

  it.each([
    ["beer", "Siren craft Brewery Paloma Gose", "Can", "Siren Paloma Gose", "Can"],
    ["alcohol-free", "Brewdog Punk AF - Low Alcohol 0.5%", "Bottle", "BrewDog Punk AF - Low alcohol", "Bottle"],
    ["beer", "Camden Town Brewery Camden Hells", "Can", "Camden Hells", "Can"],
    ["beer", "Firece Iron Brew", "Can", "Fierce Iron Brew", "Can"],
    ["beer", "Indian Brewery Company Juicy Mango", "Can", "Indian Juicy Mango", "Can"],
    ["beer", "Kirkstall Brewery Kirkstall Judicious", "Can", "Kirkstall Judicious", "Can"],
    ["beer", "Kirstall Judicious", "Can", "Kirkstall Judicious", "Can"],
    ["alcohol-free", "Koppaberg Strawberry And Lime (Alcohol Free) 0.5%", "Bottle", "Kopparberg Strawberry & Lime - Alcohol free", "Bottle"],
    ["beer", "Loch Lomand Zoom Time", "Can", "Loch Lomond Zoom Time", "Can"],
    ["beer", "Nethergate Brewery Growling Dog Tropical Ipa", "Can", "Growling Dog Tropical IPA", "Can"],
    ["beer", "Nethergate Growling dog Tropical IPA", "Can", "Growling Dog Tropical IPA", "Can"],
    ["beer", "Oakham Ales Oakham Citra", "Can", "Oakham Citra", "Can"],
    ["beer", "Oakham Citra", "Can", "Oakham Citra", "Can"],
    ["beer", "Kirkstall Judicious", "440ml Can", "Kirkstall Judicious", "Can"],
    ["beer", "Brewdog Elvis Juice", "440ml Can", "BrewDog Elvis Juice", "Can"],
    ["beer", "Oakham Citra", "440ml Can", "Oakham Citra", "Can"],
    ["other", "Lilley's Rhubarb Cider", "Pint", "Lilleys Cider Rhubarb", "Pint"],
    ["other", "Lilley's Tropical Cider", "Pint", "Lilleys Cider Tropical", "Pint"],
    ["other", "Lilley's Pina Colada Cider", "Pint", "Lilleys Cider Pina Colada", "Pint"],
    ["other", "Lilley's Peach Cider", "Pint", "Lilleys Cider Peach", "Pint"],
    ["other", "Lilley's Bee Sting Cider", "Pint", "Lilleys Cider Bee Sting", "Pint"],
    ["other", "Lilley's Gladiator Cider", "Pint", "Lilleys Cider Gladiator", "Pint"],
    ["other", "Lilley's Mango Cider", "Pint", "Lilleys Cider Mango", "Pint"],
    ["alcohol-free", "Becks Blue 0.1%", "Bottle", "Beck's Blue - Alcohol free", "Bottle"],
  ])("replaces only the older branch price for %s %s in the same serving", (category, label, size, prior, priorSize) => {
    const venueId = branch.venueId;
    const board: UkPriceBundleRow = {
      venueId, name: branch.venueName, category, standing: "listed", lane: "site-harvest",
      drinkLabel: label, servingSize: size, observedAt: "2026-12-22", priceGbp: 3.80,
      publisher: "realalefinder.com", sourceUrl: "https://www.realalefinder.com/beerboard/?pub-name",
      basis: null, sampleSize: null,
    };
    const [fact] = branchMenuRows(pack, id);
    const build = (day: string) => {
      const held = [{ ...board, observedAt: day }];
      const out: UkPriceBundleRow[] = [];
      addListingSiteRows([{ listing: { sourceId: id, publisher: pack.source }, rows: [
        { ...fact!, category, drinkLabel: prior, servingSize: priorSize },
        { ...fact!, category, drinkLabel: prior, servingSize: "330ml Can" },
        { ...fact!, category, drinkLabel: prior + " Special", servingSize: priorSize },
      ] }], {
        owners: new Map(), servedRefs: new Set(), baselineDays: ownReadingDays(held, new Map()),
        beerBoards: beerBoardServings(held, new Map()),
        report: { droppedRefusedHost: 0, droppedUnresolvedVenue: 0, droppedOlderThanOnRecord: 0 },
        push: row => out.push(row),
      });
      return out.map(row => [row.drinkLabel, row.servingSize]);
    };
    expect(build("2026-12-22")).toEqual([[prior, "330ml Can"], [prior + " Special", priorSize]]);
    expect(build("2026-11-18")).toHaveLength(3);
    expect(build("2026-11-19")).toHaveLength(3);
  });

  it.each([
    ["other", "Aspall Cyder", "Pint", "Baileys", "Single"],
    ["alcohol-free", "Guinness 0.0", "Can", "Beck's Blue", "Bottle"],
  ])("keeps distinct %s servings on the menu when a tap board lists only part of the range", (category, label, size, extra, extraSize) => {
    const venueId = branch.venueId;
    const board: UkPriceBundleRow = {
      venueId, name: branch.venueName, category, standing: "listed", lane: "site-harvest",
      drinkLabel: label, servingSize: size, observedAt: "2026-12-22", priceGbp: 3.80,
      publisher: "realalefinder.com", sourceUrl: "https://www.realalefinder.com/beerboard/?pub-name",
      basis: null, sampleSize: null,
    };
    const [fact] = branchMenuRows(pack, id);
    const build = (held: UkPriceBundleRow[]) => {
      const out: UkPriceBundleRow[] = [];
      addListingSiteRows([{ listing: { sourceId: id, publisher: pack.source }, rows: [
        { ...fact!, category, drinkLabel: label, servingSize: size },
        { ...fact!, category, drinkLabel: extra, servingSize: extraSize },
      ] }], {
        owners: new Map(), servedRefs: new Set(), baselineDays: ownReadingDays(held, new Map()),
        beerBoards: beerBoardServings(held, new Map()),
        report: { droppedRefusedHost: 0, droppedUnresolvedVenue: 0, droppedOlderThanOnRecord: 0 },
        push: row => out.push(row),
      });
      return out;
    };
    const result = build([board]);
    expect(result.map(row => [row.drinkLabel, row.servingSize, row.menuOnly])).toEqual([[extra, extraSize, true]]);
    expect(result.every(isValidUkPriceBundleRow)).toBe(true);
    expect(authoritativeBundleRows(result)).toEqual([]);
    expect(isValidUkPriceBundleRow({ ...result[0], publisher: "Guinness Index" })).toBe(false);
    expect(isValidUkPriceBundleRow({ ...result[0], sourceUrl: "https://example.org/menu" })).toBe(false);
    const menu = { ...board, sourceUrl: "https://example.org/menu", publisher: "example.org" };
    expect(build([board, menu])).toEqual([]);
    expect(build([menu, board])).toEqual([]);
    expect(build([{ ...board, category: "beer", drinkLabel: "Bitter", servingSize: "Pint" }])
      .every(row => !row.menuOnly)).toBe(true);
  });

  it("distinguishes earlier Guinness Index snapshots from outlet-specific Spooners read times", () => {
    const later = { ...branch, venueRef: 4, venueId: "venue-second", observedAt: "2026-12-01T12:30:05.895Z" };
    const branches = [branch, later];
    const index = {
      ...pack, branches, sourceId: "guinness-index-uk", source: "Guinness Index",
      sourceUrl: "https://spoons.jackburgess.co.uk/assets/index-Hn3m0HjX.js",
    };
    expect(branchMenuRows(index, index.sourceId).map(row => row.previousSnapshot)).toEqual([true, undefined]);
    expect(branchMenuRows({ ...pack, branches }, id).every(row => !row.previousSnapshot)).toBe(true);
    const [prior] = branchMenuRows(index, index.sourceId);
    const restricted: UkPriceBundleRow = {
      ...prior!, name: branch.venueName, lane: "listing-site", standing: "listed", menuOnly: true,
      publisher: index.source, basis: null, sampleSize: null,
    };
    expect(isValidUkPriceBundleRow(restricted)).toBe(true);
    for (const mutation of [
      { drinkLabel: "Another beer" }, { servingSize: "Half pint" }, { publisher: "Spooners" },
      { sourceUrl: "https://spoons.jackburgess.co.uk/other" },
    ]) expect(isValidUkPriceBundleRow({ ...restricted, ...mutation })).toBe(false);
  });
});

describe("a pub page featuring a few named pints", () => {
  const venueId = "venue-uk-n11587799385";
  const featured: UkPriceBundleRow = {
    ...product, venueId, name: "Counting House", standing: "listed", lane: "site-harvest",
    publisher: "belhaven.co.uk", basis: null, sampleSize: null, observedAt: "2026-12-19",
    sourceUrl: "https://www.belhaven.co.uk/pubs/dunbartonshire/counting-house",
    drinkLabel: "Tennents", priceGbp: 4.05,
  };
  const guinness = {
    venueId, ...product, observedAt: "2026-04-11T15:22:15.762Z",
    sourceUrl: "https://guinndex.co.uk/pub/counting-house-dumbarton", priceGbp: 4.8,
  };
  function read(held: UkPriceBundleRow[], curated = new Map<string, string>()) {
    const results: UkPriceBundleRow[] = [];
    const pint = { ...guinness, sourceUrl: "https://www.cheapestpint.uk/pub/counting-house-dumbarton" };
    addListingSiteRows([
      { listing: { sourceId: "guinndex-uk", publisher: "Guinndex" }, rows: [guinness] },
      { listing: { sourceId: "cheapestpint-uk", publisher: "Cheapest Pint" }, rows: [
        { ...pint, drinkLabel: "Carling" },
        { ...pint, drinkLabel: "Tennent's" },
        { ...pint, drinkLabel: "Lager" },
        { ...pint, drinkLabel: "Carling", servingSize: "Half pint" },
        { ...pint, drinkLabel: "Strongbow" },
      ] },
    ], {
      owners: new Map(), servedRefs: new Set(), baselineDays: ownReadingDays(held, curated),
      beerBoards: beerBoardServings(held, curated),
      report: { droppedRefusedHost: 0, droppedUnresolvedVenue: 0, droppedOlderThanOnRecord: 0 },
      push: row => results.push(row),
    });
    expect(results.filter((row) => row.drinkLabel === "Strongbow")).toMatchObject([
      { category: "other", drinkLabel: "Strongbow" },
    ]);
    return results.filter((row) => row.category === "beer");
  }

  it("keeps a differently named pint in its original menu slot without changing the pin", () => {
    const rows = read([featured]);
    expect(rows.map(row => [row.drinkLabel, row.menuOnly])).toEqual([["Guinness", true], ["Carling", true]]);
    expect(rows.every(isValidUkPriceBundleRow)).toBe(true);
    expect(authoritativeBundleRows([...rows, featured])).toEqual([featured]);
    const [stout, lager] = rows;
    expect(isValidUkPriceBundleRow({ ...stout, sourceUrl: "https://guinndex.co.uk/" })).toBe(false);
    expect(isValidUkPriceBundleRow({ ...lager, sourceUrl: "https://www.cheapestpint.uk/pub/" })).toBe(false);
    expect(isValidUkPriceBundleRow({ ...lager, servingSize: "Half pint" })).toBe(false);
    expect(isValidUkPriceBundleRow({ ...lager, drinkLabel: "Lager" })).toBe(false);
  });

  it("keeps the original precedence for full menus, another source or curated prices", () => {
    const menu = { ...featured, sourceUrl: featured.sourceUrl + "/menu" };
    expect(read([{ ...featured, drinkLabel: "House beer" }])).toEqual([]);
    expect(read([{ ...featured, sourceUrl: "https://www.belhaven.co.uk/pubs/dunbartonshire/counting-house/events" }])).toEqual([]);
    expect(read([menu])).toEqual([]);
    expect(read([featured, menu])).toEqual([]);
    expect(read([menu, featured])).toEqual([]);
    expect(read([{ ...featured, publisher: "Different pub" }])).toEqual([]);
    expect(read([featured], new Map([[ownReadingKey(venueId, "beer"), "2026-12-18"]]))).toEqual([]);
  });
});
