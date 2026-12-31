import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { basePubMenu } from "@/lib/harvestOverlayPrices.server";
import { menuBasketItems } from "@/lib/menuBasket";
import { listedBeerPintRow } from "@/lib/beerPintServing";
import { runtimeBundlePricesForCategory } from "@/lib/runtimeBundlePrices";
import { currentBaseListedPint } from "@/lib/ukBasePublishedPrices";
import { operatorBundleDrinkFields } from "@/lib/bundleDrinkFields";
import { venueMenuNote } from "@/lib/menuTerms";
import { parseSiteHarvestLedgerText } from "@/lib/siteHarvestLedgerCore";
import { authoritativeBundleRows, bundlePricesForCategory, parseUkPriceBundleRows, type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { applyDrinkPriceUpdatesToMenu, drinkFromPriceUpdate } from "@/lib/drinkPriceUpdates";
import { addListingSiteRows, addSiteHarvestRows } from "../scripts/build_uk_price_bundle.mjs";
import { ownReadingDays } from "../scripts/lib/ownReadings.mjs";
import { packUkPriceBundleRows } from "@/lib/ukPriceBundleStorage";
import { namedBundleMenuUpdates, venueDisplayMenuUpdates } from "@/lib/venuePriceUpdates";

const lords = "venue-uk-w169291627";
const lion = "venue-uk-w174015901";
const queen = "venue-uk-w286088040";
const surprise = "venue-tih8y3";

const talbot = "venue-uk-w979332633";
const whiteLion = "venue-uk-w601313370";

function editions(venues = [lords, lion, queen, surprise], readings = [
  "2026-12-29T05:19:08.356Z", "2026-12-29T05:20:18.650Z",
  "2026-12-29T05:20:03.883Z", "2026-12-29T04:46:23.042Z",
]) {
  const text = readFileSync("data/uk_prices/operator_menus_2026_12.jsonl", "utf8");
  return parseSiteHarvestLedgerText(text.split("\n").filter((line) =>
    venues.some((id) => line.includes(id))).join("\n"))
    .filter((row) => readings.includes(row.observedAt ?? ""))
    .map(({ venueId, name, host, sourceUrl, observedAt, category, drinkLabel, servingSize, priceGbp, menuOnly, priceColumn }) => ({
      venueId, name, publisher: host, sourceUrl, observedAt, category, drinkLabel, servingSize, priceGbp, menuOnly,
      ...(priceColumn === undefined ? {} : { priceColumn }),
      lane: "site-harvest", standing: "listed",
    }));
}

it("shows the Bridgwater club tariff without offering its pints as public prices", () => {
  const id = "venue-uk-w135114703";
  const rows = editions([id], ["2026-12-28T20:02:36.413Z"]);
  const menu = parseUkPriceBundleRows(packUkPriceBundleRows(rows));
  expect(menu).toHaveLength(93);
  expect(venueDisplayMenuUpdates(menu)).toHaveLength(93);
  expect(menu.filter((item) => item.drinkLabel === "Guinness")).toEqual(expect.arrayContaining([
    expect.objectContaining({ servingSize: "Pint", priceGbp: 4.9 }),
    expect.objectContaining({ servingSize: "Half pint", priceGbp: 2.45 }),
  ]));
  expect(namedBundleMenuUpdates(menu)).toEqual([]);
  expect(authoritativeBundleRows(menu)).toEqual([]);
  expect(menu.some(listedBeerPintRow)).toBe(false);
  expect(venueMenuNote(id)).toContain("guest");
  const pint = menu.find((item) => item.drinkLabel === "Guinness" && item.servingSize === "Pint")!;
  expect(parseUkPriceBundleRows([{ ...pint, menuOnly: undefined }])).toEqual([]);
  expect(parseUkPriceBundleRows([{ ...pint, venueId: lion }])).toEqual([]);
  expect(parseUkPriceBundleRows([{ ...pint, drinkLabel: "Unlisted beer" }])).toEqual([]);
  const days = ownReadingDays(menu, new Map());
  for (const category of ["beer", "cider-pint", "wine"]) {
    expect(days.get(id + "|" + category)).toBe("2026-12-28");
  }
  expect(ownReadingDays([{ ...pint, venueId: lion }], new Map()).size).toBe(0);
});

it("uses the same default pint for the Lazy Fox map and venue without treating it as a printed measure", () => {
  const rows = editions(["venue-uk-w127099420"], ["2026-12-29T17:36:11.063Z"]);
  const menu = parseUkPriceBundleRows(packUkPriceBundleRows(rows));
  const shown = runtimeBundlePricesForCategory(menu, "beer").listed;
  expect(shown).toMatchObject({ priceGbp: 5.75, servingSize: "pint" });
  expect(currentBaseListedPint(menu)).toEqual(shown);
  // The area sample uses the raw measurements. The venue reader applies the default.
  expect(bundlePricesForCategory(menu, "beer").listed).toMatchObject({ priceGbp: 6.4, servingSize: "Pint" });
  const beer = menu.find((row) => row.drinkLabel === "Brewdog Punk IPA" && row.servingSize === "unknown")!;
  for (const variant of [
    { priceGbp: 1.99 }, { servingSize: "Half pint" }, { servingSize: "Bottle" },
    { menuOnly: true as const }, { priceColumn: 1 },
  ]) {
    const sample = [{ ...beer, ...variant }];
    expect(runtimeBundlePricesForCategory(sample, "beer").listed).toBeNull();
    expect(currentBaseListedPint(sample)).toBeNull();
  }
  const full = [{ ...beer, priceGbp: 1.99, servingSize: "Pint" }];
  expect(runtimeBundlePricesForCategory(full, "beer").listed?.priceGbp).toBe(1.99);
  expect(currentBaseListedPint(full)?.priceGbp).toBe(1.99);
});

it("keeps the unmeasured Lazy Fox flute on the menu and compares measured glasses", () => {
  const rows = editions(["venue-uk-w127099420"], ["2026-12-29T17:36:11.063Z"]);
  const menu = parseUkPriceBundleRows(packUkPriceBundleRows(rows));
  const flute = menu.filter((row) => row.servingSize === "Flute");
  expect(menu).toHaveLength(72);
  expect(bundlePricesForCategory(menu, "wine").listed).toMatchObject({
    priceGbp: 7.7, drinkLabel: "Jolaseta Rose", servingSize: "175ml",
  });
  expect(venueDisplayMenuUpdates(flute)).toEqual([
    expect.objectContaining({ drinkName: "Botter Prosecco Doc Spumante", priceGbp: 7.2, servingSize: "Flute" }),
  ]);
  expect(namedBundleMenuUpdates(flute)).toEqual([]);
  expect(parseUkPriceBundleRows([{ ...flute[0]!, venueId: lion }])).toEqual([]);
  expect(parseUkPriceBundleRows([{ ...flute[0]!, drinkLabel: "Pinot Grigio" }])).toEqual([]);
});

it("keeps the Chequer Inn coffee and half serves on the right menu", () => {
  const id = "venue-uk-n1122370186";
  const rows = editions([id], ["2026-12-29T17:48:06.669Z"]);
  const menu = parseUkPriceBundleRows(packUkPriceBundleRows(rows));
  expect(menu).toHaveLength(94);
  expect(venueDisplayMenuUpdates(menu).some((row) => row.drinkName === "Lungo Barista")).toBe(true);
  const halves = menu.filter((row) => row.servingSize === "Half (unit not stated)");
  expect(halves.map((row) => row.priceGbp)).toEqual([2, 1.5, 1.5, 1.85]);
  expect(halves[0]).toMatchObject({ drinkLabel: "Bitburger Drive Draught 0.0%", menuOnly: true });
  const defaults = menu.filter((row) => row.category === "beer" && row.servingSize === "unknown");
  expect(defaults).toHaveLength(3);
  expect(defaults.every(listedBeerPintRow)).toBe(true);
  expect(namedBundleMenuUpdates(halves)).toEqual([]);
  expect(parseUkPriceBundleRows([{ ...halves[0]!, venueId: lion }])).toEqual([]);
  expect(parseUkPriceBundleRows([{ ...halves[0]!, drinkLabel: "Whisky" }])).toEqual([]);
});

it("keeps the earlier Guinness prices selectable beside the later pints without replacing either comparison", () => {
  const tavern = "venue-uk-w815659597";
  const rows = editions([tavern, lion], ["2026-12-29T12:08:31.197Z", "2026-12-29T05:20:18.650Z"]);
  for (const [id, earlierPrice, listedPrice, day, url] of [
    [tavern, 5, 7.5, "2026-12-15", "https://pubwatchuk.co.uk/london/venue/london--paternoster-tavern--w815659597"],
    [lion, 6.2, 6, "2026-11-02", "https://pubwatchuk.co.uk/yorkshire/venue/sheffield--old-red-lion--w174015901"],
  ] as const) {
    const earlier = rows.find((row) => row.venueId === id && row.drinkLabel === "Guinness" && row.priceGbp === earlierPrice)!;
    const listed = {
      venueId: id, name: null, category: "beer", drinkLabel: "Guinness", servingSize: "Pint",
      standing: "listed", lane: "listing-site", publisher: "PubWatch UK", sourceUrl: url, priceGbp: listedPrice, observedAt: day,
    };
    const parsed = parseUkPriceBundleRows([listed, earlier]);
    const basket = menuBasketItems(id, [], basePubMenu(id, parsed));
    expect(basket).toHaveLength(2);
    expect(basket.map((item) => item.unitPence)).toEqual(expect.arrayContaining([earlierPrice * 100, listedPrice * 100]));
    expect(new Set(basket.map((item) => item.id)).size).toBe(2);
    expect(basket.find((item) => item.unitPence === earlierPrice * 100)?.serving).toContain("menu");
    expect(currentBaseListedPint(parsed)?.priceGbp).toBe(listedPrice);
    expect(parseUkPriceBundleRows([{ ...earlier, menuOnly: undefined }])).toEqual([]);
  }
});

it("keeps Exeter’s jugs, sharing cocktails, dashes and assumed pints out of regular prices", () => {
  const rows = editions(["venue-uk-n13233166101", "venue-uk-w223734495"], [
    "2026-12-29T11:35:28.206Z", "2026-12-29T11:36:30.969Z",
  ]);
  for (const [size, count] of [["4 pint pitcher", 13], ["2 PINT", 8], ["Dash", 14], ["Pint (assumed)", 3]] as const) {
    const measures = rows.filter((row) => row.servingSize === size);
    const parsed = parseUkPriceBundleRows(measures);
    expect(parsed).toHaveLength(count);
    expect(authoritativeBundleRows(parsed)).toEqual([]);
    expect(parseUkPriceBundleRows(measures.map((row) => ({ ...row, menuOnly: undefined })))).toEqual([]);
  }
  const shots = rows.filter((row) => row.category === "shot" && row.servingSize === "25ml");
  expect(authoritativeBundleRows(parseUkPriceBundleRows(shots))).toHaveLength(17);
});

it("expands shared prices without inventing a bottle volume or a single shot price", () => {
  const menu = editions([
    "venue-uk-w492644797", "venue-uk-w223734495", "venue-uk-w232946880", "venue-uk-n1436288414",
  ], [
    "2026-12-29T22:03:41.551Z", "2026-12-29T11:36:30.969Z", "2026-12-29T12:49:52.660Z", "2026-07-13",
  ]);
  const rows = parseUkPriceBundleRows(menu);
  for (const [venueId, price, names] of [
    ["venue-uk-w492644797", 3.2, ["Fanta Lemon", "Fanta Orange", "Riverrock Still", "Riverrock Sparkling"]],
    ["venue-uk-w223734495", 3.9, ["Baby Guinness", "Squashed frog", "Brain Damage", "Slippery Nipple", "Flatliner"]],
  ] as const) {
    const items = rows.filter((r) => r.venueId === venueId && r.priceGbp === price && names.some((n) => n === r.drinkLabel));
    expect(venueDisplayMenuUpdates(items).map((r) => r.drinkName).sort()).toEqual([...names].sort());
    expect(namedBundleMenuUpdates(items)).toEqual([]);
    expect(currentBaseListedPint(items)).toBeNull();
  }
  expect(rows.some((r) => r.drinkLabel === "Bombs and Shooters")).toBe(false);
  const bottles = rows.filter((r) => r.venueId === "venue-uk-n1436288414" && r.category === "wine" &&
    r.servingSize === "Bottle" && /^(?:Lanson|Laurent Perrier|Veuve Clicquot)/.test(r.drinkLabel ?? ""));
  expect(bottles.map((r) => r.priceGbp).sort()).toEqual([50, 60, 70, 85]);
  expect(authoritativeBundleRows(bottles)).toEqual([]);
  expect(rows.find((r) => r.venueId === "venue-uk-w232946880" && r.drinkLabel === "Double espresso"))
    .toMatchObject({ servingSize: "Double", priceGbp: 3.95, menuOnly: true });
  expect(venueMenuNote("venue-uk-w223734495")).toContain("two for £5");
  expect(venueMenuNote("venue-uk-w736600487")).toContain("10% service charge for groups of six or more");
});

it("keeps the Doyen’s named wine measures on its own menu", () => {
  const id = "venue-uk-w155000474";
  const rows = editions([id], ["2026-12-29T21:15:10.930Z"]);
  const menu = parseUkPriceBundleRows(packUkPriceBundleRows(rows));
  expect(menu).toHaveLength(rows.length);
  const canti = menu.filter((row) => row.drinkLabel?.startsWith("Canti Prosecco") && row.servingSize === "200ml");
  expect(canti.map((row) => row.priceGbp)).toEqual([9.5, 9.5]);
  const mocktails = menu.filter((r) => ["Rocky Rum Punch", "Nojito"].includes(r.drinkLabel ?? ""));
  expect(venueDisplayMenuUpdates(mocktails).map((r) => [r.drinkName, r.category, r.priceGbp]).sort())
    .toEqual([["Nojito", "alcohol-free", 6.95], ["Rocky Rum Punch", "alcohol-free", 6.95]]);
  for (const change of [{ priceGbp: 7 }, { venueId: "venue-uk-n1" }, { sourceUrl: "https://example.invalid/" }]) {
    expect(venueDisplayMenuUpdates(mocktails.map((r) => ({ ...r, ...change })))).toEqual([]);
  }
  expect(authoritativeBundleRows(menu)).toEqual([]);
  const antigal = menu.filter((r) => r.drinkLabel === "Antigal Estimulo Malbec");
  expect(antigal.map((r) => r.servingSize).sort()).toEqual(["175ml", "250ml", "Bottle"]);
  expect(parseUkPriceBundleRows(canti.map((r) => ({ ...r, menuOnly: undefined })))).toEqual([]);
});

it("keeps the April Guinness beside the current pint and the December 2022 soft-drink tariff", () => {
  const rows = editions(["venue-uk-n261743426"], ["2022-12-21", "2026-04-02"]);
  const extra = rows.filter((r) => r.servingSize === "Pint (April 2026 menu)");
  const historical = parseUkPriceBundleRows(extra);
  expect(historical).toMatchObject([{ drinkLabel: "Guinness", priceGbp: 5.8, menuOnly: true }]);
  expect(currentBaseListedPint(historical)).toBeNull();
  expect(venueDisplayMenuUpdates(historical)).toHaveLength(1);
  expect(parseUkPriceBundleRows(extra.map((row) => ({ ...row, menuOnly: undefined })))).toEqual([]);
  expect(rows.some((r) => r.drinkLabel === "Coke" && r.servingSize === "Splash" && r.priceGbp === 0.9)).toBe(true);
  expect(venueMenuNote("venue-uk-w70298958")).toContain("12.5%");
});

it("keeps each Woolly Sheep measure on its own edition", () => {
  const rows = editions(["venue-uk-n28345948"], ["2026-12-28T17:22:13.942Z", "2026-12-29T11:38:52.854Z"]);
  const pint = rows.find((row) => row.drinkLabel === "Knowle Spring" && row.servingSize === "Pint")!;
  const regular = rows.find((row) => row.drinkLabel === "Pepsi" && row.servingSize === "Regular")!;
  expect(parseUkPriceBundleRows([pint, regular])).toHaveLength(2);
  expect(authoritativeBundleRows(parseUkPriceBundleRows(rows))).toEqual([]);
  expect(parseUkPriceBundleRows([
    { ...regular, sourceUrl: pint.sourceUrl, observedAt: pint.observedAt },
    { ...pint, sourceUrl: regular.sourceUrl, observedAt: regular.observedAt },
    { ...pint, menuOnly: undefined }, { ...regular, menuOnly: undefined },
  ])).toEqual([]);
});

it("keeps the Light Bar columns in order and the Paternoster double separate", () => {
  const light = "venue-uk-w205408905";
  const tavern = "venue-uk-w815659597";
  const rows = editions([light, tavern], ["2026-12-29T14:12:59.199Z", "2026-12-29T12:08:31.197Z"]);
  const columns = rows.filter((row) => row.priceColumn !== undefined);
  const parsed = parseUkPriceBundleRows(packUkPriceBundleRows(columns));
  expect(parsed.map((row) => [row.venueId, row.category, row.priceColumn, row.priceGbp])).toEqual([
    [light, "wine", 1, 8.5], [light, "wine", 2, 38],
    [light, "alcohol-free", 1, 6.5], [light, "alcohol-free", 2, 35],
  ]);
  expect(authoritativeBundleRows(parsed)).toEqual([]);
  const drinks = venueDisplayMenuUpdates(parsed);
  expect(drinks).toHaveLength(4);
  expect(drinks.every((item) => item.servingSize?.endsWith("size not stated"))).toBe(true);
  const coffee = parseUkPriceBundleRows(rows.filter((row) => row.venueId === tavern && row.drinkLabel === "Espresso"));
  expect(coffee.map((row) => [row.servingSize, row.priceGbp])).toEqual([["Not stated", 4], ["Double", 4.5]]);
  expect(venueDisplayMenuUpdates(coffee)).toHaveLength(2);
  expect(authoritativeBundleRows(coffee)).toEqual([]);
  for (const row of parsed) {
    expect(parseUkPriceBundleRows([
      { ...row, priceColumn: 3 }, { ...row, priceColumn: row.priceColumn === 1 ? 2 : 1 },
      { ...row, drinkLabel: "Something else" }, { ...row, venueId: lion }, { ...row, menuOnly: undefined },
      { ...row, observedAt: "2026-12-30" }, { ...row, sourceUrl: row.sourceUrl + "?v=2" },
    ])).toEqual([]);
  }
  expect(venueMenuNote(tavern)).toContain("12.5%");
  expect(venueMenuNote(light)).toContain("Copper Bar");
});

it("keeps the four earlier menus available without changing the pint or category comparison", () => {
  const rows = editions();
  const accepted = parseUkPriceBundleRows(packUkPriceBundleRows(rows));
  expect(rows).toHaveLength(420);
  expect(accepted).toMatchObject(rows);
  expect(venueDisplayMenuUpdates(accepted)).toHaveLength(420);
  expect(authoritativeBundleRows(accepted)).toEqual([]);
  expect(namedBundleMenuUpdates(accepted)).toEqual([]);
  expect(accepted.some(listedBeerPintRow)).toBe(false);

  for (const [pub, label, category, size, amount] of [
    [lords, "Beer Street", "beer", "Pint", 4.95],
    [lords, "Beer Street", "beer", "440ml can", 5.6],
    [lords, "Guinness Draught 0.0%", "alcohol-free", "Bottle or can", 6],
    [lords, "Jack Daniels", "whisky", "25ml", 5.2],
    [lords, "Jack Daniels", "whisky", "50ml", 9.9],
    [lion, "John Smith’s", "beer", "Half pint", 2.5],
    [lion, "John Smith’s", "beer", "Pint", 5],
    [queen, "Heineken 0.0", "alcohol-free", "Pint", 5.6],
    [queen, "Baileys", "other", "50ml", 5.5],
    [surprise, "Cherry Negroni", "cocktail", "Not stated", 14],
  ] as const) {
    const serving = accepted.filter((row) => row.venueId === pub && row.drinkLabel === label && row.servingSize === size);
    expect(serving).toHaveLength(1);
    expect(serving[0]).toMatchObject({ category, priceGbp: amount, menuOnly: true });
  }
  expect(accepted.some((row) => row.venueId === lion && row.drinkLabel === "Guinness" && row.servingSize === "Pint")).toBe(false);
});

it("limits the special measure to the named pour on its own menu edition", () => {
  const beer = editions().find((row) => row.drinkLabel === "Beer Street" && row.servingSize === "Pint");
  expect(beer).toBeDefined();
  expect(parseUkPriceBundleRows([
    { ...beer, observedAt: "2026-12-30" },
    { ...beer, menuOnly: undefined },
    { ...beer, venueId: lion },
    { ...beer, publisher: "another.example" },
    { ...beer, category: "wine" },
    { ...beer, drinkLabel: "Another beer" },
  ])).toEqual([]);
  expect(venueMenuNote(lords)).toContain("event nights");
  expect(venueMenuNote(lion)).toContain("September 2026");
  expect(venueMenuNote(queen)).toContain("measures");
  expect(venueMenuNote(surprise)).toContain("autumn 2026");
});

it("preserves the Welsh menu measures and keeps assumptions out of comparison prices", () => {
  const readings = editions([talbot, whiteLion], ["2026-12-29T06:48:17.689Z", "2026-12-29T06:48:30.907Z"]);
  const rows = parseUkPriceBundleRows(packUkPriceBundleRows(readings));
  const menu = venueDisplayMenuUpdates(rows);
  expect(menu).toHaveLength(241);
  expect(menu.filter((drink) => drink.servingSize === "Pint (assumed)")).toHaveLength(15);
  expect(authoritativeBundleRows(rows)).toEqual([]);
  expect(namedBundleMenuUpdates(rows)).toEqual([]);
  expect(rows.some(listedBeerPintRow)).toBe(false);
  for (const [pub, label, size, price] of [
    [talbot, "MADRI", "Half pint", 3],
    [talbot, "MADRI", "Pint", 5.8],
    [talbot, "Guinness", "Half pint", 3.2],
    [talbot, "Ladera Verde Sauvignon Blanc", "Not stated", 27.5],
    [talbot, "cointreau", "Not stated", 4.6],
    [whiteLion, "Foster’s", "Pint (assumed)", 4.8],
    [whiteLion, "Baileys", "50ml", 4.8],
    [whiteLion, "Thatchers Gold", "Bottle", 5.1],
  ] as const) {
    const matches = menu.filter((drink) => drink.venueKey === pub && drink.drinkName === label && drink.servingSize === size);
    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({ priceGbp: price, menuOnly: true });
  }
  expect(rows.some((row) => row.drinkLabel === "Guinness" && row.servingSize !== "Half pint")).toBe(false);

  const lower = rows.find((row) => row.drinkLabel === "cointreau")!;
  expect(venueDisplayMenuUpdates([
    { ...lower, venueId: whiteLion },
    { ...lower, observedAt: "2026-12-30" },
    { ...lower, category: "gin" },
    { ...lower, drinkLabel: "cointreau flavoured dessert" },
  ])).toEqual([]);
});

it("keeps the Borough High Street menu glasses separate from wine and pint comparisons", () => {
  const id = "venue-uk-w90830735";
  const menu = editions([id], ["2026-12-29T08:03:43.565Z"]);
  const rows = parseUkPriceBundleRows(packUkPriceBundleRows(menu));
  const drinks = venueDisplayMenuUpdates(rows);
  expect(drinks).toHaveLength(70);
  expect(authoritativeBundleRows(rows)).toEqual([]);
  expect(namedBundleMenuUpdates(rows)).toEqual([]);
  expect(rows.some(listedBeerPintRow)).toBe(false);
  expect(drinks.filter((drink) => drink.drinkName === "Panuelo Blanco, Spain")
    .map((drink) => [drink.servingSize, drink.priceGbp])).toEqual(expect.arrayContaining([
    ["125ml", 5], ["175ml", 6], ["250ml", 7.75], ["Bottle", 22.5],
  ]));
  expect(drinks).toContainEqual(expect.objectContaining({
    drinkName: "Bottega Gold Prosecco, Italy", servingSize: "Not stated", priceGbp: 45,
  }));
  const glass = menu.find((row) => row.servingSize === "175ml")!;
  expect(parseUkPriceBundleRows([
    { ...glass, observedAt: "2026-12-30" },
    { ...glass, venueId: lords },
    { ...glass, menuOnly: undefined },
  ])).toEqual([]);
  expect(venueMenuNote(id)).toContain("no effective date");
});

it("adds the missing drinks at The Runner and Gomshall Mill without changing their comparisons", () => {
  const runner = "venue-uk-w143471965";
  const mill = "venue-uk-w523401631";
  const menu = editions([runner, mill], ["2026-12-29T10:42:18.481Z", "2026-12-29T11:21:24.215Z"]);
  const rows = parseUkPriceBundleRows(packUkPriceBundleRows(menu));
  const drinks = venueDisplayMenuUpdates(rows);
  expect(menu).toHaveLength(259);
  expect(drinks).toHaveLength(259);
  expect(drinks.filter((drink) => drink.venueKey === runner)).toHaveLength(97);
  expect(authoritativeBundleRows(rows)).toEqual([]);
  expect(namedBundleMenuUpdates(rows)).toEqual([]);
  expect(rows.some(listedBeerPintRow)).toBe(false);

  for (const [venueKey, drinkName, servingSize, priceGbp, category] of [
    [runner, "Cold Latte", "Not stated", 4.95, "coffee"],
    [runner, "Espresso", "Solo", 2.7, "coffee"],
    [runner, "The Runner Mai Tai", "Not stated", 9.5, "cocktail"],
    [runner, "Mango Mule", "Not stated", 6.5, "alcohol-free"],
    [mill, "Bombay Sapphire", "25ml", 4.7, "gin"],
    [mill, "Stormhoek Pure Shiraz 0%", "175ml", 5.75, "alcohol-free"],
    [mill, "Fonseca Bin 27", "125ml", 7.95, "wine"],
  ] as const) {
    expect(drinks).toContainEqual(expect.objectContaining({ venueKey, drinkName, servingSize, priceGbp, category }));
  }
  for (const name of ["Espresso", "Bombay Sapphire"]) {
    const serving = menu.find((row) => row.drinkLabel === name)!;
    expect(parseUkPriceBundleRows([
      { ...serving, venueId: lords },
      { ...serving, observedAt: "2026-12-30" },
      { ...serving, sourceUrl: "https://example.org/menu.pdf" },
      { ...serving, drinkLabel: "House drink" },
      { ...serving, menuOnly: undefined },
    ])).toEqual([]);
  }
  expect(venueMenuNote(runner)).toContain("extra espresso shot");
  expect(venueMenuNote(mill)).toContain("£3.60");
});

it("keeps Letheringsett's earlier menu out of pint and wine comparisons", () => {
  const id = "venue-uk-w131345429";
  const menu = editions([id], ["2026-12-29T09:56:34.260Z"]);
  const rows = parseUkPriceBundleRows(packUkPriceBundleRows(menu));
  const drinks = venueDisplayMenuUpdates(rows);
  expect(drinks).toHaveLength(206);
  expect(authoritativeBundleRows(rows)).toEqual([]);
  expect(namedBundleMenuUpdates(rows)).toEqual([]);
  expect(rows.some(listedBeerPintRow)).toBe(false);
  expect(drinks.filter((drink) => drink.drinkName === "Guinness")
    .map((drink) => [drink.servingSize, drink.priceGbp])).toEqual([["Half pint", 3.3]]);
  expect(drinks).toContainEqual(expect.objectContaining({
    drinkName: "Guinness 0.0%", category: "alcohol-free", servingSize: "568ml", priceGbp: 6.2,
  }));
  expect(drinks.filter((drink) => drink.drinkName === "Ferreira Tawny NV")
    .map((drink) => drink.priceColumn).sort()).toEqual([1, 2, 3]);
  const pint = menu.find((row) => row.category === "beer" && row.servingSize === "Pint")!;
  expect(parseUkPriceBundleRows([
    { ...pint, venueId: lords },
    { ...pint, observedAt: "2026-12-30" },
    { ...pint, menuOnly: undefined },
    { ...pint, drinkLabel: "Guinness" },
  ])).toEqual([]);
  expect(venueMenuNote(id)).toContain("created in 2025 and has no effective date");
});

// Most sizes need no special allowance. They still belong to an earlier menu.
it("binds ordinary measures and unlabelled port columns to their earlier menu", () => {
  const menu = editions(["venue-uk-w131345429"], ["2026-12-29T09:56:34.260Z"]);
  const half = menu.find((row) => row.drinkLabel === "Guinness" && row.servingSize === "Half pint")!;
  const port = menu.find((row) => row.drinkLabel === "Ferreira Tawny NV" && row.priceColumn === 1)!;
  expect(parseUkPriceBundleRows([half, port])).toHaveLength(2);
  const invalid = parseUkPriceBundleRows([
    { ...half, venueId: lords }, { ...half, menuOnly: undefined },
    { ...port, venueId: lords }, { ...port, menuOnly: undefined },
    { ...port, priceColumn: 4 }, { ...port, drinkLabel: "House red" },
  ]);
  expect(invalid).toEqual([]);
  const reread = { ...half, observedAt: "2026-12-30", menuOnly: undefined };
  expect(parseUkPriceBundleRows([half, reread, { ...reread, menuOnly: true }, port])
    .map((row) => row.drinkLabel)).toEqual(["Guinness", "Ferreira Tawny NV"]);
  expect(parseUkPriceBundleRows([
    reread,
    { ...reread, sourceUrl: half.sourceUrl!.replace("//www.", "//") },
    { ...reread, sourceUrl: half.sourceUrl + "?v=1#page=7" },
    { ...reread, sourceUrl: half.sourceUrl!.replace("kings-head-drinks-menu.pdf", "%6Bings-head-drinks-menu.pdf") },
    { ...reread, drinkLabel: "Amstel", servingSize: "Pint", sourceUrl: half.sourceUrl + " " },
    { ...reread, sourceUrl: half.sourceUrl!.replace("www.", "").replace("drinks-", "dr%69nks-") },
    { ...reread, sourceUrl: half.sourceUrl!.replace(".pdf", "%2E%70df") },
    { ...port, observedAt: reread.observedAt, venueId: lords },
  ])).toEqual([]);
  const mixed = {
    ...reread, venueId: "venue-uk-w218162795", name: "The Chequers Inn", publisher: "the-chequers-ettington.co.uk",
    sourceUrl: "https://www.the-chequers-ettington.co.uk/s/Drinks-Menu.pdf", observedAt: "2026-11-30T23:20:29.967Z",
    drinkLabel: "Butty Bach", servingSize: "pint", priceGbp: 4.6,
  };
  expect(authoritativeBundleRows(parseUkPriceBundleRows([mixed]))).toHaveLength(1);
});

it("keeps all 31 Lant Street wine list prices and compares only the 12 Clapham beer pints", () => {
  const coach = "venue-e7wfn7";
  const gladstone = "venue-xdrh5t";
  const input = readFileSync("data/uk_prices/operator_menus_2026_12.jsonl", "utf8");
  const readings = parseSiteHarvestLedgerText(input.split("\n").filter((line) =>
    line.includes(coach) || line.includes(gladstone)).join("\n")).filter((row) =>
    (row.venueId === coach && row.observedAt === "2026-12-29T09:47:45.114Z") ||
    (row.venueId === gladstone && row.observedAt === "2026-12-29T04:13:29.561Z"));
  const menu: UkPriceBundleRow[] = [];
  addSiteHarvestRows(readings, {
    owners: new Map(), servedRefs: new Set(), push: (row) => menu.push(row),
    report: { droppedRefusedHost: 0, droppedOtherBranch: 0, droppedUnresolvedVenue: 0 },
  });
  expect(menu).toHaveLength(74);
  const rows = parseUkPriceBundleRows(packUkPriceBundleRows(menu));
  const drinks = venueDisplayMenuUpdates(rows);
  expect(drinks).toHaveLength(74);
  expect(drinks.filter((drink) => drink.venueKey === coach)).toHaveLength(43);
  const pints = authoritativeBundleRows(rows).filter(listedBeerPintRow);
  expect(pints).toHaveLength(12);
  expect(pints.every((row) => row.venueId === coach && row.servingSize === "Pint")).toBe(true);
  expect(Math.min(...pints.map((row) => row.priceGbp))).toBe(5);
  expect(pints).toContainEqual(expect.objectContaining({ drinkLabel: "Siren Memento Cask", priceGbp: 5 }));
  expect(pints).toContainEqual(expect.objectContaining({ drinkLabel: "Amstel", priceGbp: 6.8 }));

  for (const [drinkLabel, drinkSubtype] of [
    ["Krombacher Weizen Wheat beer", "beer-wheat"],
    ["Drop Project Crush Hazy pale", "beer-pale-ale"],
    ["Schremser Haus Austrian pilsner", "beer-pilsner"],
    ["Gravity Well Spacetime Foam Helles lager", "beer-lager"],
    ["Estrella Galicia Lager", "beer-lager"],
    ["Damm Lemon Lager & lemon", "beer-lager"],
    ["Gravity Well Galaxies Apart NEIPA", "beer-ipa"],
  ]) {
    expect.soft(pints).toContainEqual(expect.objectContaining({ drinkLabel, drinkSubtype }));
  }
  expect.soft(drinks).toContainEqual(expect.objectContaining({
    venueKey: coach, drinkName: "Frozen Daiquiri (also mango)", category: "cocktail", priceGbp: 8,
  }));
  expect.soft(drinks).toContainEqual(expect.objectContaining({
    venueKey: coach, drinkName: "Pimentae Espresso Martini (tequila, on tap)", category: "cocktail", abv: 14.5,
  }));

  const amstel = drinks.find((drink) => drink.drinkName === "Amstel")!;
  const original = drinkFromPriceUpdate({ ...amstel, style: undefined, abv: 4, priceGbp: 5.4 });
  const refreshed = applyDrinkPriceUpdatesToMenu(coach, [original], [amstel]);
  expect.soft(refreshed).toMatchObject([{ name: "Amstel", style: "Lager", abv: 4.1, priceGbp: 6.8 }]);
  expect.soft(drinks.find((drink) => drink.drinkName === "Guinness 0.0")?.abv).toBe(0);
  const wineList = rows.filter((row) => row.venueId === gladstone && row.category === "wine");
  expect.soft(wineList).toHaveLength(30);
  const assembled = applyDrinkPriceUpdatesToMenu(gladstone, [], drinks);
  for (const [style, count] of [["White", 13], ["Red", 10], ["Sparkling", 4], ["Rosé", 3]] as const) {
    const glasses = assembled.filter((item) => item.category === "wine" && item.style === style);
    expect.soft(glasses).toHaveLength(count);
    if (style === "Rosé") expect.soft(glasses.every((item) => item.name === "Pinot Grigio Ramato Il Barco")).toBe(true);
  }
  const [rosé] = wineList.filter((row) => row.drinkSubtype === "wine-rose");
  expect.soft(parseUkPriceBundleRows([
    { ...rosé, printedStyle: "RED" }, { ...rosé, printedStyle: "Something else" },
    { ...rosé, printedStyle: "ROSÉ", drinkSubtype: undefined },
    { ...rosé, printedStyle: "ROSÉ", lane: "listing-site" },
  ])).toEqual([]);
  for (const [drinkSubtype, count] of [["wine-white", 13], ["wine-red", 10], ["wine-sparkling", 4], ["wine-rose", 3]] as const) {
    expect.soft(wineList.filter((row) => row.drinkSubtype === drinkSubtype)).toHaveLength(count);
  }
  for (const [label, drinkSubtype] of [
    ["Le Pionnier Blanc", "wine-white"], ["Sangiovese Allegri", "wine-red"], ["Pinot Grigio Ramato Il Barco", "wine-rose"],
  ]) {
    const prices = wineList.filter((row) => row.drinkLabel === label);
    expect(prices).toHaveLength(3);
    expect.soft(prices.every((row) => row.drinkSubtype === drinkSubtype)).toBe(true);
  }

  const assumed = rows.filter((row) => row.servingSize === "Pint (assumed)");
  expect(assumed.map((row) => row.drinkLabel).sort()).toEqual(["Corona 0.0", "Guinness 0.0", "Lucky Saint"]);
  expect(assumed.every((row) => row.menuOnly && row.category === "alcohol-free")).toBe(true);
  expect(namedBundleMenuUpdates(assumed)).toEqual([]);
  for (const [venueKey, drinkName, servingSize, priceGbp, category] of [
    [coach, "Heineken", "Bottle or can", 5, "beer"],
    [coach, "Crafty Apple Cider", "Pint", 6.6, "other"],
    [coach, "Wiper & True Kaleidoscope AF", "Pint", 6.5, "alcohol-free"],
    [coach, "Côtes de Provence Rosé", "Large glass", 12.8, "wine"],
    [gladstone, "Prosecco Portenova", "125ml", 7.5, "wine"],
    [gladstone, "Le Pionnier Blanc", "250ml", 9.5, "wine"],
    [gladstone, "Sangiovese Allegri", "Bottle", 26, "wine"],
    [gladstone, "Nozeco Sparkling White", "Bottle", 30, "alcohol-free"],
  ] as const) {
    expect(drinks).toContainEqual(expect.objectContaining({ venueKey, drinkName, servingSize, priceGbp, category }));
  }
  // Exercise the two real directory rows with and without the later operator list.
  const pack = JSON.parse(readFileSync("data/uk_prices/pubwatch_gaps.json", "utf8"));
  const prior = pack.rows.filter((row: { venueId: string }) => row.venueId === "venue-uk-w99929008");
  function directoryWines(operator: UkPriceBundleRow[]) {
    const kept: UkPriceBundleRow[] = [];
    const report = {
      droppedOtherBranch: 0, droppedRefusedHost: 0, droppedUnresolvedVenue: 0, droppedOlderThanOnRecord: 0,
    };
    addListingSiteRows(prior, {
      listing: { sourceId: "pubwatch-uk", publisher: "PubWatch UK" },
      owners: new Map([["w99929008", gladstone]]), servedRefs: new Set(["w99929008"]),
      pubIdentities: new Map([["way/99929008", { name: "The Gladstone Arms" }]]),
      baselineDays: ownReadingDays(operator, new Map()), push: (row) => kept.push(row), report,
    });
    return { kept, replaced: report.droppedOlderThanOnRecord };
  }
  const earlier = directoryWines([]);
  expect(earlier.kept).toHaveLength(2);
  expect(earlier.kept.every((row) => row.servingSize === "175ml" && row.priceGbp === 7.25)).toBe(true);
  expect(directoryWines(rows)).toEqual({ kept: [], replaced: 2 });
  for (const label of ["Sangiovese Allegri", "Le Pionnier Blanc"]) {
    // The operator list replaces the two older directory glasses for this category.
    const glasses = rows.filter((row) => row.venueId === gladstone && row.drinkLabel === label && row.servingSize === "175ml");
    expect(glasses).toMatchObject([{ priceGbp: 7.25, publisher: "thegladpub.co.uk", category: "wine" }]);
  }
  expect(venueMenuNote(coach)).toContain("assumed");
  expect(venueMenuNote(gladstone)).toContain("125ml");
});

it("limits an operator's printed details to the corresponding drink", () => {
  const cache = new Map<string, string | null>();
  const spritz = { drinkLabel: "Negroni Spritz", printedStyle: "Spritzes" };
  expect(operatorBundleDrinkFields(spritz, "cocktail", cache))
    .toMatchObject({ drinkSubtype: "cocktail-spritz", printedStyle: "Spritzes" });
  expect(operatorBundleDrinkFields({ drinkLabel: "Negroni" }, "cocktail", cache))
    .toMatchObject({ drinkSubtype: "cocktail-classic" });
  expect(operatorBundleDrinkFields({ drinkLabel: "Rioja", printedStyle: "Spritzes" }, "wine", cache))
    .toEqual({ drinkLabel: "Rioja", drinkSubtype: "wine-red" });
  const whiskey = { drinkLabel: "Redbreast 12 Cask Strength", printedStyle: "Single Pot Still" };
  expect(operatorBundleDrinkFields(whiskey, "whisky", cache)).toMatchObject({
    drinkSubtype: "whisky-irish", printedStyle: "Single Pot Still",
  });
  expect(operatorBundleDrinkFields({ drinkLabel: "Rioja Blanco", printedStyle: "WHITE" }, "wine", cache))
    .toMatchObject({ drinkSubtype: "wine-white" });
  expect(operatorBundleDrinkFields({ drinkLabel: "Rioja", printedStyle: "Single Pot Still" }, "wine", cache))
    .toEqual({ drinkLabel: "Rioja", drinkSubtype: "wine-red" });
  const rosé = { drinkLabel: "Pinot Grigio", printedStyle: "ROSÉ", printedAbv: 11 };
  expect(operatorBundleDrinkFields(rosé, "wine", cache)).toEqual({
    drinkLabel: "Pinot Grigio", drinkSubtype: "wine-rose", printedStyle: "ROSÉ", abv: 11,
  });
  for (const printedStyle of [undefined, "House specials"]) {
    expect(operatorBundleDrinkFields({ drinkLabel: "Pinot Grigio", printedStyle }, "wine", cache)).toEqual({
      drinkLabel: "Pinot Grigio", drinkSubtype: "wine-white",
    });
  }
  expect(operatorBundleDrinkFields({ drinkLabel: "Amstel", printedStyle: "ROSÉ" }, "beer", cache))
    .toEqual({ drinkLabel: "Amstel", drinkSubtype: "beer-lager" });
});

it("rejects invalid operator strengths without treating alcohol-free servings as pints", () => {
  const [lager] = editions(["venue-e7wfn7"], ["2026-12-29T09:47:45.114Z"]).filter((row) => row.drinkLabel === "Amstel");
  expect(lager).toBeDefined();
  const valid = { ...lager, abv: 4.1 };
  expect(parseUkPriceBundleRows([valid])).toMatchObject([valid]);
  expect(parseUkPriceBundleRows([
    ...[null, 0, 0.5, -1, 101, "4.1", Infinity, NaN].map((abv) => ({ ...lager, abv })),
    { ...valid, category: "alcohol-free" }, { ...valid, drinkLabel: undefined },
    { ...valid, lane: "listing-site" }, { ...valid, publisher: "another.example" },
  ])).toEqual([]);
});

it("shows unsized Irish drinks only on their reviewed drinks lists", () => {
  const menu = {
    venueId: "venue-ie-n10926065352", publisher: "www.clanardcourt.ie", observedAt: "2026-12-29",
    sourceUrl: "https://www.clanardcourt.ie/wp-content/uploads/2026/10/Baileys-Bar-Drinks-Menu-2026.pdf",
    lane: "site-harvest", standing: "listed", basis: null, sampleSize: null, name: "Bailey’s Bar & Bistro",
  } as const;
  const drinks: UkPriceBundleRow[] = [
    { ...menu, category: "cocktail", drinkLabel: "‘Athy Spirit’ Old Fashioned", priceGbp: 13 },
    { ...menu, category: "alcohol-free", drinkLabel: "Gordons Zero Gin", priceGbp: 5.8 },
    { ...menu, venueId: "venue-ie-w1532670313", name: "Bunkers Bar and Restaurant", publisher: "bunkers.ie",
      sourceUrl: "https://bunkers.ie/menus/breakfast/",
      category: "coffee", drinkLabel: "Latté", priceGbp: 3.9 },
    { ...menu, venueId: "venue-ie-w231199022", name: "JL O'Neill", publisher: "oneillsmerrionrow.ie",
      sourceUrl: "https://www.oneillsmerrionrow.ie/dinner-menu/",
      category: "coffee", drinkLabel: "Iced Latte Macchiato", priceGbp: 4.5 },
    { ...menu, venueId: "venue-ie-r14462907", name: "Doheny and Nesbitt", publisher: "dohenyandnesbitts.ie",
      sourceUrl: "https://dohenyandnesbitts.ie/wp-content/uploads/Doheny-Nesbitt-A5-Drinks-Booklet-July-2026-Yellow-Pages.pdf",
      category: "alcohol-free", drinkLabel: "Crodino", priceGbp: 9 },
  ];
  expect(venueDisplayMenuUpdates(drinks).map((item) => item.drinkName)).toEqual(drinks.map((row) => row.drinkLabel));
  for (const row of drinks) {
    expect(venueDisplayMenuUpdates([
      { ...row, venueId: "venue-ie-n9186780832" },
      { ...row, priceGbp: 5 },
      { ...row, observedAt: "2026-12-30" },
      { ...row, sourceUrl: "https://www.clanardcourt.ie/other.pdf" },
      { ...row, servingSize: "Pint" },
    ])).toEqual([]);
  }
});
