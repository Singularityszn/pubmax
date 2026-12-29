import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";

import { DrinkPricesSection } from "@/app/pubs/[id]/DrinkPricesSection";
import DrinkMenu from "@/components/drinks/DrinkMenu";
import { isBeerPintBundleRow, isRecordedPintPrice, listedBeerPintRow } from "@/lib/beerPintServing";
import { applyDrinkPriceUpdatesToMenu } from "@/lib/drinkPriceUpdates";
import { selectListedPourObservations } from "@/lib/landingNonBeerEligibility";
import { runtimeBundlePricesForCategory } from "@/lib/runtimeBundlePrices";
import { parseUkPriceBundleRows, type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { namedBundleMenuUpdates, venueDisplayMenuUpdates } from "@/lib/venuePriceUpdates";
import { addSiteHarvestRows } from "../scripts/build_uk_price_bundle.mjs";
import { ownReadingDays } from "../scripts/lib/ownReadings.mjs";

const venueId = "venue-uk-n11658441";
const first: UkPriceBundleRow = {
  venueId, name: "The Bull", sourceUrl: "https://thebullcharlbury.com/", publisher: "thebullcharlbury.com",
  standing: "listed", lane: "site-harvest", observedAt: "2026-12-19T07:00:00Z", basis: null, sampleSize: null,
  category: "wine", drinkLabel: "Azumbre Verdejo", servingSize: "unknown", priceGbp: 8, priceColumn: 1, menuOnly: true,
};

it("keeps equal-priced spirits from one maker apart without repeating one pour", () => {
  const quote = (category: string, drinkLabel = "Ramsbury") => ({
    ...first, drinkLabel, category, priceGbp: 4, priceColumn: undefined, servingSize: "Not stated",
  });
  const gin = quote("gin");
  const vodka = quote("vodka");
  const render = (rows: UkPriceBundleRow[]) => renderToStaticMarkup(createElement(DrinkPricesSection, {
    prices: { status: "ready", rows },
  }));
  for (const pair of [[gin, vodka], [vodka, gin]]) {
    const page = render([...pair, ...pair]);
    expect(page.match(/£4\.00/g)).toHaveLength(2);
    expect(page).toContain("Gin");
    expect(page).toContain("Vodka");
    expect(page.match(/id="drink-[0-9a-f]+"/g)).toHaveLength(1);
  }
  for (const pair of [[quote("alcohol-free"), quote("cocktail")], [quote("shot"), vodka]]) {
    expect(render(pair).match(/£4\.00/g)).toHaveLength(1);
  }
});

it("keeps measured drinks from samples or menus with required charges off comparison surfaces", () => {
  const cases = [
    {
      venueId: "venue-uk-w670306544", publisher: "thelittlemillinn.co.uk", servingSize: "175ml",
      sourceUrl: "https://thelittlemillinn.co.uk/eat-drink",
      notice: "sample wine list",
    },
    {
      venueId: "venue-uk-n3357929212", publisher: "theritzlondon.com", servingSize: "175ml",
      sourceUrl: "https://www.theritzlondon.com/secret-garden-and-rivoli-bar-wine-and-spirits-menu",
      notice: "£30 minimum spend per person",
    },
    {
      venueId: "venue-uk-n2689449566", publisher: "k2karaoke.com", servingSize: "125ml",
      sourceUrl: "https://k2karaoke.com/wp-content/uploads/2025/11/k2karaoke-2511-drinks-web.pdf",
      notice: "16 November to 31 December 2026",
    },
    {
      venueId: "venue-uk-n1591177495", publisher: "botecodobrasil.com", servingSize: "175ml",
      sourceUrl: "https://www.botecodobrasil.com/_files/ugd/e882b5_bed43cc5b63041ed84bf6c84183eaf70.pdf",
      notice: "adds a 10% service charge",
    },
    {
      venueId: "venue-uk-n5349615442", publisher: "thecrownwoodstock.com", servingSize: "500ml",
      sourceUrl: "https://thecrownwoodstock.com/menus/wine.pdf", notice: "sample menus",
    },
  ];
  for (const { notice, ...menu } of cases) {
    const line: UkPriceBundleRow = { ...first, ...menu, priceColumn: undefined };
    const rows = parseUkPriceBundleRows([line]);
    expect(rows).toHaveLength(1);
    const updates = venueDisplayMenuUpdates(rows);
    expect(updates).toHaveLength(1);
    expect(namedBundleMenuUpdates(rows)).toEqual([]);
    expect(runtimeBundlePricesForCategory(rows, "wine").listed).toBeNull();
    const drinks = applyDrinkPriceUpdatesToMenu(menu.venueId, [], updates);
    expect(drinks).toHaveLength(1);
    const page = renderToStaticMarkup(createElement(DrinkPricesSection, { prices: { status: "ready", rows } }));
    const list = renderToStaticMarkup(createElement(DrinkMenu, { venueId: menu.venueId, drinks }));
    for (const html of [page, list]) {
      expect(html).toContain(notice);
      if (menu.venueId === "venue-uk-n3357929212" || menu.venueId === "venue-uk-n2689449566") {
        expect(html).toContain("12.5%");
      }
      expect(html).toContain(menu.servingSize);
      expect(html).toContain("£8.00");
    }
    for (const change of [
      { menuOnly: undefined }, { venueId }, { publisher: "example.org" },
      { sourceUrl: "https://example.org/wine" }, { servingSize: "Pint", category: "beer" },
    ]) expect(parseUkPriceBundleRows([{ ...line, ...change }])).toHaveLength(0);
  }
});

it("shows sample and archived pints at the Bulls Head without replacing the recorded pint", () => {
  const sample = {
    ...first, venueId: "venue-uk-w525169089", publisher: "bullsheadinn.com", priceColumn: undefined,
    category: "beer", servingSize: "Pint", drinkLabel: "Cruzcampo", priceGbp: 6.7, observedAt: "2026-10-28",
    sourceUrl: "https://bullsheadinn.com/wp-content/uploads/Menus/Bulls-Head-Inn-Drinks_Menu.pdf",
  };
  const archive = {
    ...sample, drinkLabel: "Asahi", observedAt: "2024-05-13",
    sourceUrl: "https://bullsheadinn.com/wp-content/uploads/2024/05/DRINKS-MENU-Bulls-Head-Inn-_May-2024_FINAL.pdf",
  };
  const recorded = {
    ...first, venueId: sample.venueId, category: "beer", drinkLabel: "Guinness", name: null,
    servingSize: "Pint", priceColumn: undefined, priceGbp: 6.7, menuOnly: undefined,
    sourceUrl: "https://pubwatchuk.co.uk/south-east/venue/rural-ewhurst-cranleigh--bulls-head--w525169089",
    publisher: "PubWatch UK", lane: "listing-site", observedAt: "2026-12-15",
  };
  const rows = parseUkPriceBundleRows([sample, archive, recorded]);
  expect(venueDisplayMenuUpdates(rows).map((drink) => drink.drinkName)).toEqual(["Cruzcampo", "Asahi", "Guinness"]);
  expect(rows.filter(isRecordedPintPrice).map((row) => row.drinkLabel)).toEqual(["Guinness"]);
  expect(rows.filter(listedBeerPintRow)).toEqual([rows[2]]);
  expect(namedBundleMenuUpdates(rows).map((drink) => drink.drinkName)).toEqual(["Guinness"]);
  for (const row of [sample, archive]) {
    expect(parseUkPriceBundleRows([{ ...row, menuOnly: undefined }, { ...row, venueId }])).toEqual([]);
  }
});

it("keeps the two café columns tied to the right sample menu", () => {
  const coffee = {
    ...first, venueId: "venue-uk-w217467900", publisher: "crowninn.net", category: "coffee",
    sourceUrl: "https://www.crowninn.net/wp-content/uploads/sites/2/2026/12/Angel-House-Menu-1.pdf",
    drinkLabel: "Espresso", priceGbp: 2.7,
  };
  const rows = parseUkPriceBundleRows([coffee, { ...coffee, priceColumn: 2, priceGbp: 3.1 }]);
  expect(venueDisplayMenuUpdates(rows).map((drink) => drink.priceColumn)).toEqual([1, 2]);
  expect(namedBundleMenuUpdates(rows)).toEqual([]);
  expect(parseUkPriceBundleRows([
    { ...coffee, category: "beer" }, { ...coffee, priceColumn: 3 }, { ...coffee, servingSize: "Single" },
    { ...coffee, venueId }, { ...coffee, publisher: "example.org" }, { ...coffee, menuOnly: undefined },
  ])).toEqual([]);
});

it("keeps wine flights, paired pours and large format bottles off price comparisons", () => {
  const sizes = ["3 x 100ml, one category per person", "50cl", "100ml", "Magnum", "Jereboam"];
  const menu = sizes.map((servingSize) => ({ ...first, priceColumn: undefined, servingSize }));
  const parsed = parseUkPriceBundleRows(menu);
  expect(parsed).toHaveLength(sizes.length);
  expect(venueDisplayMenuUpdates(parsed).map((row) => row.servingSize)).toEqual(sizes);
  expect(namedBundleMenuUpdates(parsed)).toEqual([]);
  expect(runtimeBundlePricesForCategory(parsed, "wine").listed).toBeNull();
  expect(parseUkPriceBundleRows(menu.map((row) => ({ ...row, category: "coffee" })))).toEqual([]);
});

it.each([
  ["venue-1iz0h7y", "wine list uses letter codes"],
  ["venue-uk-w118719811", "sample menu"],
  ["venue-uk-w118719811", "12.5% service charge is optional for groups of four or more"],
  ["venue-1hkvco4", "12.5% service charge is optional"],
  ["venue-uk-n623428274", "12.5% service charge is optional"],
  ["venue-uk-n12699215396", "10% service charge is optional"],
  ["venue-uk-n14514322701", "10% service charge is optional"],
  ["venue-uk-w1348086035", "The Snug at The Plough"],
  ["venue-uk-n2612902271", "10% service charge is optional"],
  ["venue-uk-n6573433987", "includes a draught mixer"],
  ["venue-uk-n806171946", "optional 12% service charge for tables of eight or more"],
  ["venue-uk-n806171946", "Oat milk costs 80p extra, coffee syrups £1 each and coffee liqueurs £2.80 per measure."],
  ["venue-uk-n806171946", "Doubling any spirit costs £3 extra."],
  ["venue-uk-n6286763837", "£5 guest pass per person per visit"],
  ["venue-uk-w284422200", "Bottled Coke costs 50p extra"],
])("gives the extra menu terms at %s without increasing the printed price", (id, note) => {
  const rows = [{ ...first, venueId: id, priceColumn: undefined, servingSize: "Not stated" }];
  const drinks = applyDrinkPriceUpdatesToMenu(id, [], venueDisplayMenuUpdates(rows));
  const page = renderToStaticMarkup(createElement(DrinkPricesSection, { prices: { status: "ready", rows } }));
  const list = renderToStaticMarkup(createElement(DrinkMenu, { venueId: id, drinks }));
  for (const html of [page, list]) {
    expect(html).toContain(note);
    expect(html).toContain("£8.00");
  }
});

it("keeps separate prices with no stated size at the pub without creating a comparison", () => {
  const rows = parseUkPriceBundleRows([first, { ...first, priceGbp: 36, priceColumn: 2 }]);
  expect(rows).toHaveLength(2);
  expect(namedBundleMenuUpdates(rows)).toEqual([]);
  expect(runtimeBundlePricesForCategory(rows, "wine").listed).toBeNull();
  const updates = venueDisplayMenuUpdates(rows);
  expect(updates.map((update) => update.priceGbp)).toEqual([8, 36]);
  const drinks = applyDrinkPriceUpdatesToMenu(venueId, [], updates);
  expect(new Set(drinks.map((drink) => drink.id)).size).toBe(2);
  expect(drinks.every((drink) => drink.provenance.menuOnly && drink.provenance.sourceUrl === first.sourceUrl)).toBe(true);
  const map = renderToStaticMarkup(createElement(DrinkMenu, { venueId, venueKind: "pub", venueName: "The Bull", drinks }));
  const page = renderToStaticMarkup(createElement(DrinkPricesSection, { prices: { status: "ready", rows } }));
  for (const html of [page, map]) {
    expect(html).toContain("£8.00");
    expect(html).toContain("£36.00");
    expect(html).toContain("Price 1 · size not stated");
    expect(html).toContain("Price 2 · size not stated");
    expect(html).not.toMatch(/>pint<|>glass<|>bottle<|>compare</i);
  }
});

it("does not infer a pint from a menu column, even when the beer name is recognised", () => {
  const beer = { ...first, drinkLabel: "Modelo", category: "beer", priceGbp: 3.25 };
  expect(isRecordedPintPrice(beer)).toBe(false);
  expect(listedBeerPintRow(beer)).toBe(false);
  expect(isBeerPintBundleRow(beer)).toBe(false);
  // The first column format predates the menu-only flag.
  expect(runtimeBundlePricesForCategory([{ ...beer, menuOnly: undefined }], "beer").listed).toBeNull();
  expect(runtimeBundlePricesForCategory([beer], "beer").listed).toBeNull();
  const measured: UkPriceBundleRow = { ...beer, servingSize: "Pint", priceColumn: undefined, menuOnly: undefined };
  expect(isRecordedPintPrice(measured)).toBe(true);
});

it("omits restricted prices from the drinks budget filter", () => {
  const rows = [{ ...first, drinkLabel: "Negroni", category: "cocktail", priceGbp: 7.5 }];
  const pick = (menu: typeof rows) => selectListedPourObservations(menu, new Map([[venueId, { borough: "Camden" }]]), () => true);
  expect(pick(rows).cocktail[venueId]).toBeUndefined();
  expect(pick(rows.map((row) => ({ ...row, menuOnly: undefined }))).cocktail[venueId]?.pricePence).toBe(750);
});

it("requires a labelled and dated source, an unknown serving and a positive column number", () => {
  const invalid = [
    { servingSize: "175ml" }, { priceColumn: undefined }, { priceColumn: 1.1 }, { priceColumn: 0 },
    { lane: "drink-price-update" }, { observedAt: "invalid" }, { sourceUrl: null }, { publisher: null }, { drinkLabel: "" },
  ].map((mutation) => ({ ...first, ...mutation }));
  expect(parseUkPriceBundleRows(invalid)).toEqual([]);
  expect(venueDisplayMenuUpdates([{ ...first, menuOnly: undefined }])).toEqual([]);
});


it("shows the two operator columns once when PubWatch repeats the first price without a size", () => {
  const second = { ...first, priceColumn: 2, priceGbp: 31 };
  const directory: UkPriceBundleRow = {
    ...first, lane: "listing-site", publisher: "PubWatch UK", sourceUrl: "https://pubwatchuk.co.uk/south-west/venue/test",
    menuOnly: undefined, priceColumn: undefined, servingSize: undefined, observedAt: "2026-12-15",
  };
  const render = (rows: UkPriceBundleRow[]) => renderToStaticMarkup(createElement(DrinkPricesSection, {
    prices: { status: "ready", rows },
  }));
  for (const rows of [[directory, first, second], [second, first, directory]]) {
    expect(render(rows).match(/£8\.00/g)).toHaveLength(1);
    expect(venueDisplayMenuUpdates(rows).map((row) => row.priceColumn).sort()).toEqual([1, 2]);
    expect(rows).toHaveLength(3);
  }
  for (const distinct of [
    { ...directory, servingSize: "125ml" }, { ...directory, priceGbp: 7.5 }, { ...directory, priceGbp: 31 },
    { ...directory, drinkLabel: "Another wine" }, { ...directory, observedAt: "2026-12-22" },
    { ...directory, venueId: "venue-uk-w100" }, { ...directory, publisher: "Another directory" },
    { ...directory, sourceUrl: "https://example.org/menu/" }, { ...directory, observedAt: first.observedAt },
  ]) {
    expect(venueDisplayMenuUpdates([first, second, distinct])).toHaveLength(3);
  }
  expect(venueDisplayMenuUpdates([directory, first])).toHaveLength(2);
});

it("does not displace other published wine prices just because an unmeasured item was read today", () => {
  const rows: UkPriceBundleRow[] = [];
  addSiteHarvestRows([{ ...first, host: first.publisher }], {
    owners: new Map(), servedRefs: new Set(), push: (row) => rows.push(row),
    report: { droppedRefusedHost: 0, droppedOtherBranch: 0, droppedUnresolvedVenue: 0 },
  });
  expect(rows[0]).toMatchObject({ menuOnly: true, priceColumn: 1, servingSize: "unknown" });
  expect(ownReadingDays(rows, new Map()).size).toBe(0);
  expect(ownReadingDays([{ ...first, menuOnly: undefined }], new Map()).size).toBe(1);
});

it("keeps a pub's unmeasured prices together after comparable servings in the menu", () => {
  const rows = [
    { ...first, priceGbp: 4 },
    { ...first, priceGbp: 6, drinkLabel: "Rioja" },
    { ...first, priceGbp: 19, priceColumn: 2 },
    { ...first, priceGbp: 20, priceColumn: 2, drinkLabel: "Rioja" },
    { ...first, priceGbp: 8, drinkLabel: "Pinot Grigio", servingSize: "175ml", priceColumn: undefined, menuOnly: undefined },
  ];
  const drinks = applyDrinkPriceUpdatesToMenu(venueId, [], venueDisplayMenuUpdates(rows));
  const map = renderToStaticMarkup(createElement(DrinkMenu, { venueId, venueKind: "pub", venueName: "The Bull", drinks }));
  expect(map.match(/£\d+\.\d\d/g)).toEqual(["£8.00", "£4.00", "£19.00", "£6.00", "£20.00"]);
});

it("keeps a stated package or an unmeasured price on the menu without inferring a draught pint", () => {
  const operator = { ...first, priceColumn: undefined };
  const beer = { ...operator, category: "beer", drinkLabel: "House Special IPA" };
  const servings = ["Not stated", "2/3", "Pint can", "568ml bottle or can", "Bottle", "440ml", "Bottle or can", "Half pint", "½ pint", "1/3 pint", "2/3 pint"];
  const rows = parseUkPriceBundleRows([
    ...servings.map((servingSize) => ({ ...beer, servingSize })),
    { ...operator, category: "other", drinkLabel: "Aspall Cyder", servingSize: "Bottle" },
    { ...operator, category: "alcohol-free", drinkLabel: "Guinness 0.0%", servingSize: "440ml Can" },
    { ...operator, servingSize: "Glass" },
    { ...operator, servingSize: "Bottle" },
    { ...operator, servingSize: "Not stated" },
  ]);
  expect(venueDisplayMenuUpdates(rows).map((r) => r.servingSize)).toEqual([...servings, "Bottle", "440ml Can", "Glass", "Bottle", "Not stated"]);
  expect(namedBundleMenuUpdates(rows)).toEqual([]);
  expect(rows.some((row) => isRecordedPintPrice(row) || isBeerPintBundleRow(row))).toBe(false);
  expect(runtimeBundlePricesForCategory(rows, "beer").listed).toBeNull();
  expect(runtimeBundlePricesForCategory(rows, "wine").listed).toBeNull();
  expect(ownReadingDays(rows, new Map()).size).toBe(0);
});

it("keeps printed soft drink sizes on the menu without inventing a comparable serving", () => {
  const juice = { ...first, category: "soft-drink", drinkLabel: "Apple Juice", priceColumn: undefined };
  const sizes = ["Glass", "Large", "330ml", "Can"];
  const rows = parseUkPriceBundleRows(sizes.map((servingSize) => ({ ...juice, servingSize })));
  expect(venueDisplayMenuUpdates(rows).map((item) => item.servingSize)).toEqual(sizes);
  expect(namedBundleMenuUpdates(rows)).toEqual([]);
  expect(runtimeBundlePricesForCategory(rows, "soft-drink").listed).toBeNull();
  expect(parseUkPriceBundleRows([{ ...juice, servingSize: "Free refill" }])).toEqual([]);
});

it("shows the total for each printed sharing size and keeps it out of individual prices", () => {
  const offer = { ...first, priceColumn: undefined };
  const drinks = [
    ...["2pt pitcher", "4 pints", "6 pints"].map((servingSize) =>
      ({ ...offer, category: "beer", drinkLabel: "Cold Town Lager", servingSize, priceGbp: 27 })),
    { ...offer, category: "other", drinkLabel: "Inch’s Cider", servingSize: "2pt pitcher" },
    ...["Carafe, serves 4", "Sharing serve", "Half serve"].map((servingSize) =>
      ({ ...offer, category: "cocktail", drinkLabel: "Lychee Gin Fizz", servingSize })),
    ...["Shot", "6 shots"].map((servingSize) =>
      ({ ...offer, category: "shot", drinkLabel: "Tequila Rose", servingSize })),
  ];
  const rows = parseUkPriceBundleRows(drinks);
  expect(venueDisplayMenuUpdates(rows).map((drink) => drink.servingSize)).toEqual(drinks.map((drink) => drink.servingSize));
  expect(namedBundleMenuUpdates(rows)).toEqual([]);
  expect(rows.some(isRecordedPintPrice)).toBe(false);
  expect(ownReadingDays(rows, new Map()).size).toBe(0);
  expect(runtimeBundlePricesForCategory(rows, "beer").listed).toBeNull();
  expect(parseUkPriceBundleRows([
    { ...drinks[0], servingSize: "Pint" }, { ...drinks[0], servingSize: "4 pints for £10" },
    { ...drinks[0], category: "wine" }, { ...drinks[4], servingSize: "6 shots" },
  ])).toEqual([]);
});

it("keeps the printed sizes of small pours and house measures without assuming millilitres", () => {
  const menu = { ...first, priceColumn: undefined };
  const drinks = [
    ...["S", "D"].map((servingSize) => ({ ...menu, category: "gin", drinkLabel: "Bombay Sapphire", servingSize })),
    ...["S", "L", "Small", "Medium", "Large", "200ml bottle", "750ml bottle"].map((servingSize) => ({ ...menu, servingSize })),
    ...["Single", "Double"].map((servingSize) => ({ ...menu, category: "coffee", drinkLabel: "Espresso", servingSize })),
    ...["Can or bottle", "200ml", "Small", "275ml"].map((servingSize) => ({ ...menu, category: "soft-drink", drinkLabel: "Apple Juice", servingSize })),
    { ...menu, category: "alcohol-free", drinkLabel: "No alcohol mojito", servingSize: "Each" },
  ];
  const rows = parseUkPriceBundleRows(drinks);
  expect(rows.map((row) => row.servingSize)).toEqual(drinks.map((drink) => drink.servingSize));
  expect(namedBundleMenuUpdates(rows)).toEqual([]);
  expect(ownReadingDays(rows, new Map()).size).toBe(0);
  expect(parseUkPriceBundleRows([
    { ...menu, category: "beer", servingSize: "S" }, { ...menu, servingSize: "D" },
    { ...menu, category: "beer", servingSize: "Medium" }, { ...menu, servingSize: "Small + snack" },
    { ...menu, category: "gin", servingSize: "L" }, { ...menu, category: "shot", servingSize: "Pint" },
  ])).toEqual([]);
});

it("rejects unsupported menu restrictions on a measured pint or undocumented single price", () => {
  const beer = { ...first, category: "beer", drinkLabel: "House Special IPA", priceColumn: undefined };
  const unmeasured = { ...beer, servingSize: "Not stated" };
  expect(parseUkPriceBundleRows([
    ...["Pint", "568ml", "1pt", "unknown", "", "Draught"].map((servingSize) => ({ ...beer, servingSize })),
    { ...unmeasured, priceColumn: 1 }, { ...unmeasured, publisher: "" }, { ...unmeasured, sourceUrl: null },
    { ...unmeasured, lane: "drink-price-update" }, { ...unmeasured, observedAt: "unknown" },
    { ...unmeasured, lane: "listing-site" },
  ])).toEqual([]);
});

it("keeps printed wine columns that omit their units outside the glass comparison", () => {
  const row = { ...first, priceColumn: undefined, servingSize: "125 (unit not stated)" };
  const larger = { ...row, servingSize: "175 (unit not stated)", priceGbp: 11 };
  const sparkling = { ...row, category: "alcohol-free", drinkLabel: "Bolle Blanc de Blancs 0%" };
  const rows = parseUkPriceBundleRows([row, larger, sparkling]);
  expect(venueDisplayMenuUpdates(rows).map((item) => item.servingSize))
    .toEqual([row.servingSize, larger.servingSize, sparkling.servingSize]);
  expect(namedBundleMenuUpdates(rows)).toEqual([]);
  expect(ownReadingDays(rows, new Map()).size).toBe(0);
  expect(runtimeBundlePricesForCategory(rows, "wine").listed).toBeNull();
  expect(parseUkPriceBundleRows([{ ...row, category: "beer" }, { ...row, servingSize: "125ml" }])).toEqual([]);
});

it("keeps a schooner, pint and stein on the same draught menu and compares only its pint", () => {
  const beer = { ...first, category: "beer", drinkLabel: "Wainwrights", priceColumn: undefined };
  const rows = parseUkPriceBundleRows([
    { ...beer, servingSize: "Schooner", priceGbp: 3.7 },
    { ...beer, servingSize: "Pint", priceGbp: 5, menuOnly: undefined },
    { ...beer, servingSize: "Stein", priceGbp: 9.5 },
  ]);
  expect(venueDisplayMenuUpdates(rows).map((item) => [item.servingSize, item.priceGbp]))
    .toEqual([["Schooner", 3.7], ["Pint", 5], ["Stein", 9.5]]);
  expect(rows.filter(isRecordedPintPrice).map((item) => item.priceGbp)).toEqual([5]);
  expect(namedBundleMenuUpdates(rows).map((item) => item.servingSize)).toEqual(["Pint"]);
  expect(parseUkPriceBundleRows([{ ...beer, category: "wine", servingSize: "Stein" }])).toEqual([]);
});

it("keeps prepackaged drinks and 25ml cordials on menus without treating them as standard pours", () => {
  const item = { ...first, priceColumn: undefined };
  const beer = { ...item, category: "beer", drinkLabel: "Pacifico Clara", servingSize: "Prepackaged", priceGbp: 5 };
  const cider = { ...beer, category: "other", drinkLabel: "Rekorderlig Pear", priceGbp: 6.2 };
  const cordial = { ...item, category: "soft-drink", drinkLabel: "Lime Cordial", servingSize: "25ml", priceGbp: 1 };
  const rows = parseUkPriceBundleRows([beer, cider, cordial]);
  expect(venueDisplayMenuUpdates(rows).map((drink) => drink.servingSize)).toEqual(["Prepackaged", "Prepackaged", "25ml"]);
  expect(rows.filter(isRecordedPintPrice)).toEqual([]);
  expect(namedBundleMenuUpdates(rows)).toEqual([]);
  expect(parseUkPriceBundleRows([{ ...beer, category: "wine" }, { ...cordial, category: "wine" }])).toEqual([]);
});

it("keeps cans, measured cider and soft drink packs out of standard pours", () => {
  const can = { ...first, category: "beer", drinkLabel: "Camden Hells Lager", priceGbp: 6, priceColumn: undefined, servingSize: "Can" };
  const cider = { ...can, category: "other", drinkLabel: "Magners", servingSize: "568ml", priceGbp: 4.25 };
  const sizes = ["250ml", "300ml", "330ml", "500ml", "1.5L", "1.75L", "2L"];
  const soft = sizes.map((servingSize) => ({ ...can, category: "soft-drink", drinkLabel: "Cola", servingSize }));
  const rows = parseUkPriceBundleRows([can, cider, ...soft]);
  expect(venueDisplayMenuUpdates(rows).map((drink) => drink.servingSize)).toEqual(["Can", "568ml", ...sizes]);
  expect(rows.filter(isRecordedPintPrice)).toEqual([]);
  expect(namedBundleMenuUpdates(rows)).toEqual([]);
  expect(runtimeBundlePricesForCategory(rows, "soft-drink").listed).toBeNull();
  expect(parseUkPriceBundleRows([
    { ...can, servingSize: "568ml" }, { ...can, category: "wine" },
    { ...cider, servingSize: "Pint" }, { ...soft[0], servingSize: "2L for £5" },
  ])).toEqual([]);
});

it("shows named coffee drinks without counting the liqueur or dessert versions as coffee", () => {
  const names = ["Regular Coffee", "Iced cappucino", "Ferrero Rocher latte", "Pistachio latte", "Iced pistachio latte", "Turmeric Latte"];
  const rows = parseUkPriceBundleRows([...names, "Irish Coffee", "Pistachio latte cake", "Cointreau Coffee"].map((drinkLabel) => ({
    ...first, category: "coffee", drinkLabel, priceGbp: 4, servingSize: "Not stated", priceColumn: undefined,
  })));
  expect(rows).toHaveLength(names.length + 3);
  expect(venueDisplayMenuUpdates(rows).map((drink) => drink.drinkName)).toEqual(names);
  expect(namedBundleMenuUpdates(rows)).toEqual([]);
});

it("keeps named glass sizes and bottled soft drinks on the menu without estimating volumes", () => {
  const offer = { ...first, priceColumn: undefined };
  const sizes = ["Small glass", "Medium glass", "Large glass", "Bottle"];
  const wines = sizes.map((servingSize) => ({ ...offer, servingSize }));
  const tonic = { ...offer, servingSize: "Bottle", category: "soft-drink", drinkLabel: "Fever Tree Tonic", priceGbp: 1.35 };
  const rows = parseUkPriceBundleRows([...wines, tonic]);
  expect(venueDisplayMenuUpdates(rows).map((row) => row.servingSize)).toEqual([...sizes, "Bottle"]);
  expect(namedBundleMenuUpdates(rows)).toEqual([]);
  expect(runtimeBundlePricesForCategory(rows, "wine").listed).toBeNull();
  expect(parseUkPriceBundleRows([{ ...tonic, servingSize: "Large glass" }, { ...offer, servingSize: "Standard glass" }])).toEqual([]);
});

it("keeps a soft drink mixer, half and pint apart on one menu", () => {
  const base = { ...first, priceColumn: undefined, category: "soft-drink", drinkLabel: "Pepsi Max" };
  const sizes = ["Mixer", "Half pint", "Pint"];
  const prices = parseUkPriceBundleRows(sizes.map((servingSize, i) => ({ ...base, servingSize, priceGbp: [1.7, 2.8, 3.9][i] })));
  expect(venueDisplayMenuUpdates(prices).map((row) => row.servingSize)).toEqual(sizes);
  expect(namedBundleMenuUpdates(prices)).toEqual([]);
  expect(prices.filter(isRecordedPintPrice)).toEqual([]);
  expect(parseUkPriceBundleRows([{ ...base, category: "beer", servingSize: "Mixer" }])).toEqual([]);
});

it("keeps listed cider schooners and large spirit bottles off the pint comparison", () => {
  const item = { ...first, priceColumn: undefined };
  const rows = parseUkPriceBundleRows([
    { ...item, category: "other", drinkLabel: "Kopparberg Crisp Apple", servingSize: "Schooner", priceGbp: 4.7 },
    { ...item, category: "vodka", drinkLabel: "Grey Goose Magnum", servingSize: "1.5L", priceGbp: 320 },
    { ...item, category: "vodka", drinkLabel: "Grey Goose Jeroboam", servingSize: "3L", priceGbp: 600 },
  ]);
  expect(venueDisplayMenuUpdates(rows).map((row) => row.priceGbp)).toEqual([4.7, 320, 600]);
  expect(namedBundleMenuUpdates(rows)).toEqual([]);
  expect(parseUkPriceBundleRows([{ ...item, servingSize: "3L" }])).toEqual([]);
});

it("shows the mini keg and cider stein without counting either as a pint", () => {
  const item = { ...first, priceColumn: undefined };
  const rows = parseUkPriceBundleRows([
    { ...item, category: "beer", drinkLabel: "Früh Kölsch", servingSize: "5 litre mini keg", priceGbp: 49.95 },
    { ...item, category: "other", drinkLabel: "Bierkeller Haus Cider", servingSize: "Stein", priceGbp: 11.90 },
  ]);
  expect(venueDisplayMenuUpdates(rows).map((row) => row.servingSize)).toEqual(["5 litre mini keg", "Stein"]);
  expect(namedBundleMenuUpdates(rows)).toEqual([]);
  expect(rows.filter(isRecordedPintPrice)).toEqual([]);
  expect(parseUkPriceBundleRows([{ ...item, servingSize: "5 litre mini keg" }])).toEqual([]);
});
