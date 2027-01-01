import { describe, expect, it } from "vitest";
import { removeReplacedMenuGroups, type MenuReadingGroup } from "@/lib/harvest/menuReadingPairs";
import { hasReviewedServing, venueMenuNote } from "@/lib/menuTerms";
import { ukPriceBundleRowsFor } from "@/lib/ukPriceBundle.server";
import { basePubMenu } from "@/lib/harvestOverlayPrices.server";
import { menuBasketItems } from "@/lib/menuBasket";
import { venueDisplayMenuUpdates } from "@/lib/venuePriceUpdates";
import { hasReviewedMenuName } from "@/lib/reviewedMenuNames";
import { menuServingLabel } from "@/lib/menuServingLabel";
import { isAuthoritativeBundleRow, isListedMenuRow, ukPriceBundleCollectKey, type UkPriceBundleRow } from "@/lib/ukPriceBundle";

const first = { category: "wine", drinkLabel: "12.5% glass", priceGbp: 6.5 };
const full = { category: "wine", drinkLabel: "Picpoul de Pinet, Mirou, France", servingSize: "unknown", menuOnly: true } as const;
const firstColumn = { ...full, priceColumn: 1, priceGbp: 6.5 };
const secondColumn = { ...full, priceColumn: 2, priceGbp: 7.6 };
const group: MenuReadingGroup = {
  venueId: "venue-uk-w1383793758", publisher: "greeneking.co.uk",
  sourceUrl: "https://www.greeneking.co.uk/pubs/berkshire/stag/menu",
  earlier: "2026-09-21T22:58:47.226Z", later: "2026-12-01T03:12:23.858Z",
  before: first,
  after: [firstColumn, secondColumn],
};

function toRow(item: MenuReadingGroup["before"], observedAt: string): UkPriceBundleRow {
  const { venueId, publisher, sourceUrl } = group;
  return { ...item, venueId, publisher, sourceUrl, observedAt, lane: "site-harvest", standing: "listed",
    basis: null, sampleSize: null, name: "The Stag" };
}

const old = toRow(first, group.earlier);
const a = toRow(firstColumn, group.later);
const b = toRow(secondColumn, group.later);

function selection(rows: UkPriceBundleRow[], review = group) {
  const held = new Map(rows.map((r) => [ukPriceBundleCollectKey(r), r]));
  removeReplacedMenuGroups(held, [review, review]);
  return [...held.values()];
}

describe("complete readings of a published price group", () => {
  it("keeps the two Boosh cocktail pages distinct without pricing unlisted flavour options", async () => {
    const id = "venue-uk-n2139089231";
    const { rows } = await ukPriceBundleRowsFor(id);
    const menu = basePubMenu(id, rows);
    expect(menu).toHaveLength(23);
    expect(new Set(menuBasketItems(id, [], menu).map(item => item.id)).size).toBe(23);
    expect(menu.every(item => item.category === "cocktail" && item.servingSize === "Not stated")).toBe(true);
    expect(menu.filter(item => item.priceGbp === 9.75).map(item => item.name).sort())
      .toEqual(["Long Island Iced Tea", "Pornstar Martini"]);
    expect(menu.filter(item => item.priceGbp === 9.5)).toHaveLength(21);
    expect(menu.filter(item => /argarita$/.test(item.name)).map(item => item.name).sort())
      .toEqual(["Largarita", "Margarita"]);
  });

  it("counts each Long Bar serving once across the drinks and wine lists", async () => {
    const id = "venue-uk-n2708759315";
    const { rows } = await ukPriceBundleRowsFor(id);
    const menu = basePubMenu(id, rows);
    expect(menu).toHaveLength(256);
    expect(new Set(menuBasketItems(id, [], menu).map(item => item.id)).size).toBe(256);
    expect(menu.filter(item => item.name === "Fever-Tree Mexican Lime"))
      .toMatchObject([{ priceGbp: 3.75, servingSize: "200ml" }]);
    expect(menu.filter(item => item.name === "Peroni Nastro Azzurro")
      .map(item => [item.servingSize, item.priceGbp]).sort()).toEqual([["Half pint", 3.9], ["Pint", 7.5]]);
    expect(menu.filter(item => item.name.startsWith("Dom Pérignon")).map(item => item.name).sort())
      .toEqual(["Dom Pérignon Brut 2013", "Dom Pérignon, Brut 2015"]);
    const beeTree = menu.filter(item => item.name.startsWith("Blanc de Noirs, Bee Tree"));
    expect(beeTree).toMatchObject([{ priceGbp: 14.9, servingSize: "125ml" }]);
    const coffee = rows.find(row => row.drinkLabel === "Irish Coffee")!;
    expect(venueDisplayMenuUpdates([coffee])).toMatchObject([{ priceGbp: 13, menuOnly: true }]);
    expect(venueDisplayMenuUpdates([{ ...coffee, priceGbp: 14 }])).toHaveLength(0);
  });

  it("requires every printed column and retains other wines and the original records", () => {
    const neighbour = { ...old, drinkLabel: "12% glass" };
    const original = [old, a, neighbour, b];
    expect(selection(original)).toEqual([a, neighbour, b]);
    expect(original[0]).toEqual(old);
    expect(selection([a, old])).toEqual([a, old]);
    expect(selection([old, b])).toEqual([old, b]);
    expect(selection([old, a, b], { ...group, after: [] })).toEqual([old, a, b]);
    expect(selection([old, a, b], { ...group, later: group.earlier })).toEqual([old, a, b]);
    expect(selection([old, a, b], { ...group, after: [firstColumn, firstColumn] })).toEqual([old, a, b]);
  });

  it.each([
    { venueId: "venue-uk-n900" }, { sourceUrl: "https://www.greeneking.co.uk/other" },
    { observedAt: "2026-12-03" }, { lane: "listing-site" as const }, { standing: "estimate" as const },
    { publisher: "example.org" }, { category: "other" }, { priceColumn: 4 }, { priceGbp: 6.55 },
    { servingSize: "Glass" }, { drinkLabel: "12.5% GLASS" },
  ])("requires exact printed evidence on both sides for %j", (change) => {
    expect(selection([{ ...old, ...change }, a, b])).toHaveLength(3);
    expect(selection([old, { ...a, ...change }, b])).toHaveLength(3);
  });

  it("does not discard an unconfirmed reading or an unrelated comparison", () => {
    expect(selection([{ ...old, menuOnly: true }, a, b])).toHaveLength(3);
    expect(selection([old, { ...a, menuOnly: undefined }, b])).toHaveLength(3);
    expect(selection([old, { ...a, drinkLabel: full.drinkLabel.toUpperCase() }, b])).toHaveLength(3);
    const early = "2026-01-01";
    expect(selection([old, { ...a, observedAt: early }, { ...b, observedAt: early }], { ...group, later: early })).toHaveLength(3);
  });

  it("uses named choices for one price on the same document without changing their identities", () => {
    const before = { category: "soft-drink", drinkLabel: "Tea by the Pot", menuOnly: true as const, servingSize: "Not stated", priceGbp: 3.5 };
    const after = ["Breakfast Tea", "Berry Tea"].map((drinkLabel) => ({ ...before, drinkLabel, servingSize: "Pot" }));
    const sun = {
      venueId: "venue-uk-n3016494341", publisher: "thesuninnhardingstone.co.uk",
      sourceUrl: "https://www.thesuninnhardingstone.co.uk/wp-content/uploads/2026/11/Sun-Inn-Main-Menu-AW-web.pdf",
    };
    const day = "2026-12-27";
    const tea = (item: MenuReadingGroup["before"]) => ({ ...toRow(item, day), ...sun, name: "The Sun" });
    const later = "2026-12-27T02:54:11.462Z";
    const latest = after.map((item) => ({ ...tea(item), observedAt: later }));
    const review = { ...sun, before, after, earlier: day, later };
    expect(selection([tea(before), ...latest], review)).toEqual(latest);
  });
});

describe("published measures and restrictions", () => {
  const mixer = {
    venueId: "venue-uk-n4655439069", category: "soft-drink", servingSize: "1/2",
    drinkLabel: "London Essence Original Indian Tonic Water", sourceUrl: "https://www.thepenandpencilnq.co.uk/gfx/menus_45.pdf",
    observedAt: "2026-12-29T14:22:01.481Z",
  };
  it("keeps the unitless 1/2 column separate from a dash and from a half pint", () => {
    expect(hasReviewedServing(mixer)).toBe(true);
    expect(hasReviewedServing({ ...mixer, servingSize: "Dash" })).toBe(true);
    expect(hasReviewedServing({ ...mixer, servingSize: "Half pint" })).toBe(false);
    expect(hasReviewedServing({ ...mixer, observedAt: "2026-04-01" })).toBe(false);
    expect(hasReviewedServing({ ...mixer, venueId: old.venueId })).toBe(false);
    expect(hasReviewedServing({ ...mixer, drinkLabel: "Cola" })).toBe(false);
    expect(menuServingLabel(mixer.category, mixer.servingSize, mixer.drinkLabel, null)).toBe("1/2");
    const row = { ...old, ...mixer, publisher: "thepenandpencilnq.co.uk", priceGbp: 3, menuOnly: true as const };
    expect(isListedMenuRow(row)).toBe(true);
    expect(isAuthoritativeBundleRow(row)).toBe(false);
  });

  it.each([
    ["venue-uk-n624518337", "percivalsrest.com", "995a14_98572b6d56bd4492b158ca9a00f33f4d", "2026-12-31T12:36:37.380Z", "Cappaccino", 3.5],
    ["venue-uk-w518013387", "gargunnockinn.co.uk", "ff43f0_401fde79f2c04554be71745da448c898", "2026-12-31T12:38:15.665Z", "Gaelic coffee", 7.75],
  ] as const)("keeps reviewed hot drinks on the menu and map only for %s", (venueId, publisher, file, observedAt, drinkLabel, priceGbp) => {
    const hot = {
      ...old, venueId, publisher, sourceUrl: `https://www.${publisher}/_files/ugd/${file}.pdf`,
      observedAt, category: "coffee", servingSize: "Not stated", menuOnly: true, drinkLabel, priceGbp,
    } as const;
    expect(venueDisplayMenuUpdates([hot])).toMatchObject([{ drinkName: drinkLabel, priceGbp }]);
    expect(basePubMenu(venueId, [hot])).toMatchObject([{ name: drinkLabel, priceGbp }]);
    expect(isAuthoritativeBundleRow(hot)).toBe(false);
    for (const change of [
      { venueId: old.venueId }, { sourceUrl: old.sourceUrl }, { observedAt: old.observedAt },
      { servingSize: "Pint" }, { category: "beer" }, { menuOnly: undefined },
    ]) expect(hasReviewedMenuName({ ...hot, ...change }, drinkLabel)).toBe(false);
  });

  it("keeps the eight Gargunnock teas and the hot chocolate outside coffee and pint comparisons", async () => {
    const id = "venue-uk-w518013387";
    const { rows } = await ukPriceBundleRowsFor(id);
    const drinks = basePubMenu(id, rows);
    const teas = ["Regular", "Earl Grey", "Decaf", "Peppermint", "Red berries", "Camomile", "Assam", "Green"];
    const expected = [...teas.map((name) => [name + " tea", 3] as const), ["Hot Chocolate with whipped cream", 4.5] as const];
    for (const [name, priceGbp] of expected) {
      const match = rows.filter((row) => row.drinkLabel === name);
      expect(match).toMatchObject([{ category: "other", priceGbp, menuOnly: true }]);
      expect(isAuthoritativeBundleRow(match[0]!)).toBe(false);
      expect(drinks.filter((drink) => drink.name === name)).toMatchObject([{ category: "other", priceGbp }]);
    }
  });

  it("preserves the Blue Boar dessert wine glasses without using them for standard wine comparisons", () => {
    const glass = {
      ...old, name: "The Blue Boar", venueId: "venue-uk-w251684718", publisher: "theblueboar.co.uk",
      sourceUrl: "https://theblueboar.co.uk/menu", observedAt: "2026-12-31T14:05:52.645Z",
      category: "wine", servingSize: "50ml", menuOnly: true,
    } as const;
    for (const [drinkLabel, priceGbp] of [
      ["Harveys Solera Sherry", 5.25], ["Cockburn's Port", 4.5], ["Pajzos Tokaji Aszú 2017", 6.25],
    ] as const) {
      const drink = { ...glass, drinkLabel, priceGbp };
      expect(isListedMenuRow(drink)).toBe(true);
      expect(isAuthoritativeBundleRow(drink)).toBe(false);
      expect(basePubMenu(glass.venueId, [drink])).toMatchObject([{ name: drinkLabel, priceGbp, servingSize: "50ml" }]);
      for (const patch of [
        { venueId: old.venueId }, { observedAt: old.observedAt }, { sourceUrl: old.sourceUrl }, { drinkLabel: "Merlot" },
      ]) expect(isListedMenuRow({ ...drink, ...patch })).toBe(false);
    }
  });

  it("shows both strengths from the Havn coffee menu without applying them elsewhere", () => {
    const drink = {
      ...old, name: "Havn", venueId: "venue-uk-n7141806002", category: "coffee",
      publisher: "havnportsmouth.com", sourceUrl: "https://havnportsmouth.com/menus/havn-coffee-drinks-menu.pdf",
      observedAt: "2026-08-21", servingSize: "Not stated", menuOnly: true as const,
    };
    const mild = { ...drink, drinkLabel: "Espresso (mild)", priceGbp: 3.2 };
    const strong = { ...drink, drinkLabel: "Espresso (strong)", priceGbp: 3.4 };
    expect(venueDisplayMenuUpdates([mild, strong]).map((row) => [row.drinkName, row.priceGbp])).toEqual([
      ["Espresso (mild)", 3.2], ["Espresso (strong)", 3.4],
    ]);
    for (const change of [{ venueId: group.venueId }, { category: "wine" }, { sourceUrl: group.sourceUrl },
      { observedAt: "2026-08-22" }, { drinkLabel: "Espresso (double)" }, { servingSize: "Cup" }, { menuOnly: undefined }]) {
      const other = { ...mild, ...change };
      expect(hasReviewedMenuName(other, other.drinkLabel)).toBe(false);
    }
  });

  it("preserves the Boundary House teapot and keeps hot chocolate outside coffee comparisons", async () => {
    const id = "venue-uk-w857464200";
    const { rows } = await ukPriceBundleRowsFor(id);
    const menu = basePubMenu(id, rows);
    const drink = { name: "Pot of tea", priceGbp: 2.95 };
    expect(menu.filter((item) => item.name === "Hot chocolate")).toMatchObject([
      { priceGbp: 4.25, category: "other", provenance: { menuOnly: true } },
    ]);
    expect(menu).toContainEqual(expect.objectContaining({ ...drink, servingSize: "Pot" }));
    expect(menuBasketItems(id, [], menu)).toContainEqual(expect.objectContaining({ name: drink.name, serving: "Pot", unitPence: 295 }));
    expect(venueDisplayMenuUpdates(rows)).toContainEqual(expect.objectContaining({
      drinkName: drink.name, priceGbp: drink.priceGbp, servingSize: "Pot",
    }));
  });

  it("shows the printed pot in both menus and in the basket for each tea", async () => {
    const names = ["Breakfast", "Earl Grey", "Berry", "Green", "Peppermint", "Chamomile"].map((tea) => tea + " Tea");
    for (const id of ["venue-uk-n3093157304", "venue-uk-n3016494341"]) {
      const { rows } = await ukPriceBundleRowsFor(id);
      const menu = basePubMenu(id, rows);
      const basket = menuBasketItems(id, [], menu);
      for (const name of names) {
        expect(menu).toContainEqual(expect.objectContaining({ name, servingSize: "Pot", priceGbp: 3.5 }));
        expect(basket).toContainEqual(expect.objectContaining({ name, serving: "Pot", unitPence: 350 }));
      }
    }
  });

  it("keeps distinct measures at The Bridge without repeating the earlier Conwy prices", async () => {
    const id = "venue-lla-1d4rqlf";
    const { rows } = await ukPriceBundleRowsFor(id);
    expect(rows.filter(row => row.publisher === "johnnydoughs.com" && row.menuOnly)).toHaveLength(85);
    const menu = basePubMenu(id, rows);
    expect(menu).toHaveLength(90);
    expect(new Set(menuBasketItems(id, [], menu).map(item => item.id)).size).toBe(90);
    expect(menu.filter(item => item.servingSize === "Pint")).toHaveLength(3);
    const pinot = menu.filter(item => item.name === "Pinot Grigio, Alpha Zeta");
    expect(pinot.map(item => [item.servingSize, item.priceGbp]).sort()).toEqual([
      ["175ml", 4.75], ["250ml", 6.25], ["Bottle", 18],
    ]);
    expect(menu.find(item => item.name === "Snowdon Craft Porter"))
      .toMatchObject({ servingSize: "Bottle", priceGbp: 3.95 });
    expect(venueMenuNote(id)).toContain("August 2023");
  });

  it("keeps membership, service, printed hours and exclusions with the right menus", () => {
    const note = venueMenuNote(mixer.venueId);
    for (const detail of ["9pm", "8pm", "unit", "1/2", "Burnley Wallet", "Bug In A Rug", "Banana Republic",
      "Adventures In Wonderland", "The Resurrection", "Manhattan", "Metropolitan", "House Pours", "£3.50",
      "Coffee", "iced or decaf", "£0.80"]) {
      expect(note).toContain(detail);
    }
    expect(venueMenuNote("venue-uk-n3016494341")).toContain("10% service");
    expect(venueMenuNote("venue-uk-n3093157304")).toContain("10% service");
    expect(venueMenuNote("venue-uk-n14326353382")).toContain("Members get 10% off");
    expect(venueMenuNote("venue-uk-w176136344")).toContain("Tuesday");
  });
});
