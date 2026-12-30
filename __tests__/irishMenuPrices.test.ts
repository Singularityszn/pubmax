import { expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DrinkPricesSection } from "@/app/pubs/[id]/DrinkPricesSection";
import { basePubMenu } from "@/lib/harvestOverlayPrices.server";
import { beerMenuPints } from "@/lib/beerPagePints";
import { isBeerPintBundleRow } from "@/lib/beerPintServing";
import { iePriceRow, irishPricesByVenue } from "@/lib/iePriceRow";
import { drinkFromPriceUpdate } from "@/lib/drinkPriceUpdates";
import { localMenuPint } from "@/lib/localBeerPints.server";
import { drinkMenuKey } from "@/lib/drinkMenuIdentity";
import { menuBasketItems, menuBasketSubtotalPence } from "@/lib/menuBasket";
import { NA_BRANDS } from "@/lib/nonAlcoholicDrinks";
import { venueDisplayMenuUpdates } from "@/lib/venuePriceUpdates";
import { currentBaseListedPint } from "@/lib/ukBasePublishedPrices";
import { type UkPriceBundleRow } from "@/lib/ukPriceBundle";

const sourcePint = {
  venueId: "venue-ie-w237752111", host: "bridgest.ie", sourceUrl: "https://bridgest.ie/drinks.html",
  observedAt: "2026-12-25", category: "beer", drinkLabel: "Guinness", priceEur: 7, servingSize: "Pint",
};

function expectIrishQuote(rows: UkPriceBundleRow[], amount: number) {
  const id = sourcePint.venueId;
  expect(currentBaseListedPint(rows)?.priceGbp).toBe(amount);
  expect(localMenuPint(id, rows, { id: "guinness", label: "Guinness" })?.priceGbp).toBe(amount);
  expect(basePubMenu(id, rows).map((drink) => drink.priceGbp)).toEqual([amount]);
  const page = renderToStaticMarkup(createElement(DrinkPricesSection, {
    prices: { status: "ready", rows }, currency: "EUR",
  }));
  expect(page.match(/€\d+\.\d\d/g)).toEqual([`€${amount.toFixed(2)}`]);
}

it.each(["Draught", "On tap", "House Cask", "568 ml", "1 pt", "Pint"])(
  "uses the same Irish beer reading on the pub page, pin, menu and exact search for %s", (servingSize) => {
    const other = { ...sourcePint, servingSize, priceEur: 5 };
    for (const row of [other, { ...other, observedAt: "2026-12-26" }]) {
      for (const pair of [[sourcePint, row], [row, sourcePint]]) {
        const rows = irishPricesByVenue(pair).get(sourcePint.venueId)!;
        expect(rows).toHaveLength(2);
        expectIrishQuote(rows, row === other ? 7 : 5);
      }
    }
  },
);

it("uses a displayable operator price ahead of an Irish directory report or an unusable copy", () => {
  const directory = { ...sourcePint, priceEur: 8.2, sourceType: "getpint",
    host: "www.getpint.ie", sourceUrl: "https://www.getpint.ie/pub/bridge-street" };
  const bar = iePriceRow({ ...sourcePint, sourceType: "official_menu" })!;
  for (const other of [directory, { ...directory, observedAt: "2026-12-26" },
    { ...sourcePint, observedAt: "2026-12-26", priceEur: 5.7, drinkLabel: "guinness" },
    { ...sourcePint, observedAt: "2026-12-26", priceEur: 5.7, host: undefined }]) {
    const second = iePriceRow(other)!;
    expectIrishQuote([bar, second], 7);
    expectIrishQuote([second, bar], 7);
  }
  expect(iePriceRow(directory)?.lane).toBe("listing-site");
  expectIrishQuote([iePriceRow(directory)!], 8.2);
});

it("does not count a recorded absence of size as evidence for a cheap pint", () => {
  for (const servingSize of ["Pint", "1 pt", "568 ml", "pt"]) {
    const alone = iePriceRow({ ...sourcePint, servingSize, originalServing: null, priceEur: 1.95 })!;
    expect(isBeerPintBundleRow(alone)).toBe(false);
    expect(currentBaseListedPint([alone])).toBeNull();
    expect(localMenuPint(alone.venueId, [alone], { id: "guinness", label: "Guinness" })).toBeNull();
    expect(venueDisplayMenuUpdates([alone])[0]?.priceGbp).toBe(1.95);
  }
  const stored = iePriceRow({ ...sourcePint, originalServing: null, servingSize: "Pint bottle" })!;
  expect(stored.servingSize).toBe("Pint bottle");
  expect(stored.assumedPint).toBeUndefined();
  expectIrishQuote([iePriceRow({ ...sourcePint, priceEur: 1.95 })!], 1.95);
});

it("keeps the comparable amount in the basket when a newer reading can only appear on the menu", () => {
  const eligible = iePriceRow(sourcePint)!;
  for (const priceEur of [1.95, 12.01]) {
    const restricted = iePriceRow({ ...sourcePint, priceEur, observedAt: "2026-12-26",
      originalServing: null, sizeBasis: "user-default-pint", assumedPint: true })!;
    for (const pair of [[restricted, eligible], [eligible, restricted]]) {
      expectIrishQuote(pair, 7);
      const drinks = basePubMenu(eligible.venueId, pair);
      expect(menuBasketItems(eligible.venueId, [], drinks).map((item) => item.unitPence)).toEqual([700]);
    }
    const alone = basePubMenu(eligible.venueId, [restricted]);
    expect(alone.map((drink) => drink.priceGbp)).toEqual([priceEur]);
    expect(beerMenuPints(alone)).toEqual([]);
  }
});

it.each(["1 pt", "pt", "568 ml", "Draught", "On tap", "House Cask", "unknown"])(
  "keeps the original %s rating key when the Irish source records no size", (servingSize) => {
    const legacy = iePriceRow({ ...sourcePint, servingSize })!;
    const current = iePriceRow({ ...sourcePint, servingSize, originalServing: null })!;
    const menu = (row: UkPriceBundleRow) => basePubMenu(row.venueId, [row])[0]!;
    expect(menu(current).id).toBe(menu(legacy).id);
    expect(menu(current).provenance.assumedPint).toBe(true);
    expect(menuBasketItems(current.venueId, [], [menu(current)])[0]?.serving).toBe("Pint, assumed");
    expect(currentBaseListedPint([current])?.assumedPint).toBe(true);
    const brand = { id: "guinness", label: "Guinness" };
    expect(localMenuPint(current.venueId, [current], brand)?.assumedPint).toBe(true);
    expect(localMenuPint(current.venueId, [{ ...current, priceGbp: 1.95 }], brand)).toBeNull();
    const twin = { ...sourcePint, originalServing: null, servingSize };
    const stated = { ...sourcePint, servingSize: "568ml", originalServing: "568ml", sizeBasis: "printed" };
    const resolved = irishPricesByVenue([twin, stated]).get(current.venueId)!;
    expect(resolved).toHaveLength(1);
    expect(menu(resolved[0]!).id).toBe(menu(legacy).id);
    expect(menu(resolved[0]!).servingSize).toBe("568ml");
    expect(menu(resolved[0]!).provenance.assumedPint).toBeUndefined();
  },
);

it("keeps a named package, a half and a non-beer out of Irish serving defaults", () => {
  for (const detail of [
    { servingSize: "Half pint" }, { servingSize: "Pint bottle" }, { servingSize: "330ml" },
    { drinkLabel: "Guinness can" }, { drinkLabel: "Guinness 330ml" }, { category: "wine", drinkLabel: "Merlot" },
  ]) {
    const row = iePriceRow({ ...sourcePint, originalServing: null, ...detail })!;
    expect(row.assumedPint).toBeUndefined();
    expect(currentBaseListedPint([row])).toBeNull();
  }
});

it.each([
  ["other", "Orchard Thieves"], ["other", "Rockshore Cider"],
  ["alcohol-free", "Heineken 0.0"], ["alcohol-free", "Guinness 0.0"],
  ["alcohol-free", "Heineken Draught 0.0%"], ["alcohol-free", "Guinness Draught 0.0%"],
])("preserves the rating reference for unsized Irish %s %s and marks its pint", (category, drinkLabel) => {
  const id = sourcePint.venueId;
  for (const servingSize of [undefined, "unknown", "Draught", "On tap", "Pint", "568 ml"]) {
    const before = { ...sourcePint, category, drinkLabel, servingSize };
    const current = { ...before, originalServing: null };
    const legacy = basePubMenu(id, [iePriceRow(before)!])[0]!;
    for (const fields of [{}, { assumedPint: true }, { sizeBasis: "user-default-pint" }]) {
      const row = iePriceRow({ ...current, ...fields })!;
      const drink = basePubMenu(id, [row])[0]!;
      expect(drink.id).toBe(legacy.id);
      expect(drink.provenance.assumedPint).toBe(true);
      expect(menuBasketItems(id, [], [drink])[0]?.serving).toBe("Pint, assumed");
      expect(currentBaseListedPint([row])).toBeNull();
    }
    const stated = { ...current, servingSize: "568ml", originalServing: "568ml", sizeBasis: "printed" };
    const matched = irishPricesByVenue([current, stated]).get(id)!;
    expect(matched).toHaveLength(1);
    const printed = basePubMenu(id, matched)[0]!;
    expect(printed.id).toBe(legacy.id);
    expect(printed.servingSize).toBe("568ml");
    expect(printed.provenance.assumedPint).toBeUndefined();
  }
});

it("does not infer a beer serving from other unmeasured alcohol-free drinks", () => {
  for (const drinkLabel of ["Sparkling water", "Seedlip Garden", "Nojito", "Nosecco", "Heineken 0.0 bottle"]) {
    const row = iePriceRow({ ...sourcePint, drinkLabel, category: "alcohol-free",
      servingSize: undefined, originalServing: null })!;
    expect(row.assumedPint).toBeUndefined();
  }
});

it("treats each Irish size warning as evidence, even when another field is missing", () => {
  const source = { ...sourcePint, priceEur: 1.95 };
  const warnings = [
    { originalServing: null }, { originalServing: "" }, { originalServing: "Draught" },
    { assumedPint: true }, { sizeBasis: "user-default-pint" },
    { assumedPint: true, sizeBasis: "user-default-pint" },
  ];
  for (const missing of warnings) {
    const raw = { ...source, ...missing };
    const alone = iePriceRow(raw)!;
    expect(alone.assumedPint).toBe(true);
    expect(currentBaseListedPint([alone])).toBeNull();
    expect(isBeerPintBundleRow(alone)).toBe(false);
    expect(basePubMenu(alone.venueId, [alone])[0]?.priceGbp).toBe(1.95);
    const explicit = { ...source, sizeBasis: "printed", originalServing: "Pint" };
    for (const pair of [[explicit, raw], [raw, explicit]]) {
      const result = irishPricesByVenue(pair).get(source.venueId)!;
      expect(result).toHaveLength(1);
      expect(result[0]?.assumedPint).toBeUndefined();
      expect(currentBaseListedPint(result)?.priceGbp).toBe(1.95);
    }
  }
  expect(currentBaseListedPint([iePriceRow(source)!])?.priceGbp).toBe(1.95);
});

it("recognises the known alcohol-free beer range even when the menu only supplies a brand", () => {
  for (const name of NA_BRANDS) {
    const drinkLabel = name.replace(/^./, (letter) => letter.toUpperCase()) + " 0.0";
    const raw = { ...sourcePint, category: "alcohol-free", drinkLabel, originalServing: null };
    for (const servingSize of [undefined, "Pint"]) {
      const item = iePriceRow({ ...raw, servingSize })!;
      expect(item.assumedPint, drinkLabel).toBe(true);
      expect(currentBaseListedPint([item])).toBeNull();
    }
    expect(iePriceRow({ ...raw, servingSize: "330ml can" })?.assumedPint).toBeUndefined();
  }
});

it("keeps packages and mixed headings separate from ordinary Irish pints", () => {
  for (const sourceSection of ["BOTTLES", "Bottled Beers", "Bottles & Cans", "Cans", "Packaged", "Draught and bottled"]) {
    for (const servingSize of [undefined, "unknown", "Pint"]) {
      const row = iePriceRow({ ...sourcePint, servingSize, sourceSection, originalServing: null })!;
      expect(row.assumedPint).toBeUndefined();
      expect(currentBaseListedPint([row])).toBeNull();
      expect(basePubMenu(row.venueId, [row])[0]?.priceGbp).toBe(7);
    }
  }
  const stated = { ...sourcePint, sourceSection: "Draught and bottled", originalServing: "Pint" };
  expectIrishQuote([iePriceRow(stated)!], 7);
});

it("treats reviewed Irish aliases as one pint without grouping distinct beers from that brand", () => {
  const official = iePriceRow({ ...sourcePint, sourceType: "pdf_menu" })!;
  const directory = iePriceRow({ ...sourcePint, drinkLabel: "Guinness Stout", sourceType: "getpint",
    sourceUrl: "https://www.getpint.ie/pub/bridge-street", host: "www.getpint.ie",
    observedAt: "2026-12-26", priceEur: 8 })!;
  for (const pair of [[official, directory], [directory, official]]) expectIrishQuote(pair, 7);
  const separate = { ...directory, drinkLabel: "Guinness West Indies Porter" };
  expect(basePubMenu(official.venueId, [official, separate])).toHaveLength(2);
});

it.each(["Pint", "568 ml", "1 pt", "pt"])("uses the actual %s from an Irish menu while preserving the previous rating", (originalServing) => {
  const id = sourcePint.venueId;
  for (const servingSize of ["Pint", "1 pt", "568ml", "Draught", "unknown", undefined]) {
    const legacy = { ...sourcePint, servingSize };
    const original = iePriceRow(legacy)!;
    const current = iePriceRow({ ...legacy, originalServing, sizeBasis: "printed" })!;
    const menu = basePubMenu(id, [current])[0]!;
    expect(menu.id).toBe(basePubMenu(id, [original])[0]!.id);
    expect(menu.servingSize).toBe(originalServing);
    expect(currentBaseListedPint([current])?.servingSize).toBe(originalServing);
    expect(localMenuPint(id, [current], { id: "guinness", label: "Guinness" })?.servingSize).toBe(originalServing);
    expect(menuBasketItems(id, [], [menu])[0]?.serving).toBe(originalServing);
  }
});

it("keeps the original item measure under mixed Irish headings and excludes a bottled pint", () => {
  const old = { ...sourcePint, sourceSection: "Draught and bottled" };
  expect(iePriceRow(old)).toEqual(iePriceRow(sourcePint));
  const packaged = iePriceRow({ ...sourcePint, originalServing: "Pint", sourceSection: "Bottled Beer & Cider" })!;
  expect(currentBaseListedPint([packaged])).toBeNull();
  expect(packaged.assumedPint).toBeUndefined();
  expect(packaged.servingSize).toMatch(/pint.*bottle/i);
});

it("retains the original place in the menu when a pub replaces a report", () => {
  const report = iePriceRow({ ...sourcePint, sourceType: "getpint", priceEur: 8 })!;
  const coors = iePriceRow({ ...sourcePint, drinkLabel: "Coors", priceEur: 7.5 })!;
  const actual = iePriceRow({ ...sourcePint, drinkLabel: "GUINNESS" })!;
  const menu = basePubMenu(sourcePint.venueId, [report, coors, actual]);
  expect(menu.map((drink) => [drink.name, drink.priceGbp])).toEqual([["GUINNESS", 7], ["Coors", 7.5]]);
});

it("does not mistake an assumption flag for an alcohol-free beer classification", () => {
  for (const drinkLabel of ["Seedlip Garden", "Nosecco", "Clean Co. Tequila (0%)", "Raspberry Lemonade"]) {
    for (const fields of [{ assumedPint: true }, { sizeBasis: "user-default-pint" }]) {
      const drink = { ...sourcePint, ...fields, category: "alcohol-free", originalServing: null, drinkLabel };
      const row = iePriceRow({ ...drink, servingSize: undefined })!;
      expect(row.assumedPint).toBeUndefined();
      expect(row.servingSize).toBeUndefined();
    }
  }
});

it("retains rating identity when a bottle or can replaces a missing or general Irish measure", () => {
  for (const servingSize of ["Pint", "1 pt", "568 ml", "Draught", "unknown", undefined]) {
    const raw = { ...sourcePint, servingSize };
    const stored = iePriceRow(raw)!;
    const oldMenu = basePubMenu(stored.venueId, [stored])[0]!;
    for (const change of [
      { sourceSection: "Bottled Beer", originalServing: "Pint" },
      { sourceSection: "Cans", originalServing: null }, { sourceSection: "Bottles & Cans", originalServing: null },
      { sourceSection: "Draught and bottled", originalServing: null },
      { originalServing: "330ml bottle" }, { originalServing: "Half pint" },
    ]) {
      const row = iePriceRow({ ...raw, ...change })!;
      expect(currentBaseListedPint([row])).toBeNull();
      const update = venueDisplayMenuUpdates([row])[0]!;
      expect(update.servingSize).toBe(row.servingSize);
      expect(beerMenuPints([drinkFromPriceUpdate(update)])).toEqual([]);
      const item = basePubMenu(row.venueId, [row])[0]!;
      expect(item.id).toBe(oldMenu.id);
      expect(item.servingSize).toBe(row.servingSize);
      expect(menuBasketItems(row.venueId, [], [item])[0]?.unitPence).toBe(700);
    }
  }
});

it.each(["Draught", "On tap", "House Cask"])("keeps the assumption for a matching %s copy in either order", (servingSize) => {
  const method = { ...sourcePint, servingSize };
  const other = { ...sourcePint, assumedPint: true, sizeBasis: "user-default-pint", originalServing: null };
  const brand = { id: "guinness", label: "Guinness" };
  for (const sample of [[method], [method, other], [other, method]]) {
    const rows = irishPricesByVenue(sample).get(method.venueId)!;
    expect(rows).toHaveLength(1);
    expect(currentBaseListedPint(rows)?.assumedPint).toBe(true);
    expect(localMenuPint(method.venueId, rows, brand)?.assumedPint).toBe(true);
    expect(basePubMenu(method.venueId, rows)[0]?.provenance.assumedPint).toBe(true);
    expect(currentBaseListedPint(rows.map((q) => ({ ...q, priceGbp: 1.95 })))).toBeNull();
  }
  const stated = { ...sourcePint, servingSize: "568 ml", originalServing: "568 ml" };
  for (const sample of [[method, stated], [stated, method]]) {
    const rows = irishPricesByVenue(sample).get(method.venueId)!;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.servingSize).toBe("568 ml");
    expect(rows[0]?.assumedPint).toBeUndefined();
  }
});

it("distinguishes a menu that states no measure from an unresolved legacy import", () => {
  for (const servingSize of ["Size not stated", "Not stated", "Not specified", "Draught"]) {
    const beer = iePriceRow({ ...sourcePint, servingSize })!;
    expect(beer.assumedPint).toBe(true);
    expect(currentBaseListedPint([beer])?.assumedPint).toBe(true);
    expect(menuBasketItems(beer.venueId, [], basePubMenu(beer.venueId, [beer]))[0]?.serving).toBe("Pint, assumed");
  }
  // A legacy sentinel is ambiguous. A source confirming the absence is sufficient.
  const pending = { ...sourcePint, servingSize: "unknown" };
  expect(currentBaseListedPint([iePriceRow(pending)!])).toBeNull();
  expect(currentBaseListedPint([iePriceRow({ ...pending, originalServing: null })!])?.assumedPint).toBe(true);
});

it("uses whole alcohol-free beer names and never labels a wine or spirit from a partial brand match", () => {
  for (const drinkLabel of ["Stella Rosa Non-Alcoholic Rosé", "Stella Rosa", "Coronation Lemonade", "Cronins Lemonade",
    "Asahi Plum Wine", "Kopparberg Pink Gin", "Ginger Beer", "Virgin Apple Cider Vinegar"]) {
    const item = iePriceRow({ ...sourcePint, drinkLabel, category: "alcohol-free",
      originalServing: null, servingSize: undefined })!;
    expect(item.assumedPint, drinkLabel).toBeUndefined();
    expect(item.servingSize).toBeUndefined();
  }
  for (const drinkLabel of ["Stella Artois 0.0", "Kopparberg 0.0", "Erdinger Non-Alcoholic", "Moretti Zero",
    "Heineken 0%", "Heineken Draught 0.0%", "Guinness Zero", "Free Damm 0.0", "Orchard Thieves Cider"]) {
    const item = iePriceRow({ ...sourcePint, drinkLabel, category: "alcohol-free",
      originalServing: null, servingSize: undefined })!;
    expect(item.assumedPint, drinkLabel).toBe(true);
    expect(isBeerPintBundleRow(item)).toBe(false);
  }
});

it("shows the actual Irish container without losing the rating on the normalised serving", () => {
  for (const [servingSize, originalServing] of [["500ml", "500 ml can"], ["bottle", "330 ml bottle"],
    ["half", "Half pint"], ["330 ml", "330ml bottle"], ["Pint", "Pint bottle"],
    ["Bottle or can", "bottles and cans"], ["Bottle or can", "Bottles & Cans"]]) {
    const raw = { ...sourcePint, servingSize };
    const original = iePriceRow(raw)!;
    const current = iePriceRow({ ...raw, originalServing, sizeBasis: "printed" })!;
    expect(current.servingSize).toBe(originalServing);
    expect(currentBaseListedPint([current])).toBeNull();
    const drink = basePubMenu(current.venueId, [current])[0]!;
    expect(drink.id).toBe(basePubMenu(original.venueId, [original])[0]!.id);
    expect(drink.servingSize).toBe(originalServing);
  }
});

it("does not turn an unresolved original serving into evidence for an Irish pint", () => {
  for (const servingSize of [undefined, "unknown", "Pint", "1 pt"]) {
    const unresolved = iePriceRow({ ...sourcePint, servingSize, originalServing: "unknown" })!;
    expect(unresolved.assumedPint).toBeUndefined();
    expect(currentBaseListedPint([unresolved])).toBeNull();
    expect(basePubMenu(unresolved.venueId, [unresolved])[0]?.priceGbp).toBe(7);
    expect(localMenuPint(unresolved.venueId, [unresolved], { id: "guinness", label: "Guinness" })).toBeNull();
  }
});

it("retains ratings on equivalent Irish metric units without transferring them across sizes", () => {
  for (const [servingSize, originalServing] of [["330ml", "33 cl bottle"], ["330 ml", "Bottle (0.33 l)"],
    ["50cl", "500ml Can"], ["33 cl bottle", "330 ml bottle"], ["0,33 L", "33cl"],
    ["500ml", "500 ml (bottle)"], ["500ml", "0.5 litre"]]) {
    const raw = { ...sourcePint, servingSize };
    const prior = iePriceRow(raw)!;
    const current = iePriceRow({ ...raw, originalServing })!;
    const item = basePubMenu(current.venueId, [current])[0]!;
    expect(item, originalServing).toBeDefined();
    expect(item.servingSize).toBe(originalServing);
    expect(item.id).toBe(basePubMenu(prior.venueId, [prior])[0]!.id);
    expect(currentBaseListedPint([current])).toBeNull();
  }
  const stored = { ...sourcePint, servingSize: "330ml" };
  const actual = iePriceRow({ ...stored, originalServing: "500 ml can" })!;
  const item = basePubMenu(actual.venueId, [actual])[0]!;
  expect(item.servingSize).toBe("500 ml can");
  expect(item.id).not.toBe(basePubMenu(actual.venueId, [iePriceRow(stored)!])[0]!.id);
});

it("puts imported Irish cider on the menu without setting the beer pin", () => {
  const id = sourcePint.venueId;
  const row = iePriceRow({ ...sourcePint, category: "cider", drinkLabel: "Orchard Thieves",
    originalServing: null, servingSize: undefined })!;
  expect(currentBaseListedPint([row])).toBeNull();
  const menu = basePubMenu(id, [row]);
  expect(menu).toMatchObject([{ category: "other", name: "Orchard Thieves", provenance: { assumedPint: true } }]);
  expect(menuBasketItems(id, [], menu)[0]?.serving).toBe("Pint, assumed");
});

it("uses the container on the individual drink before an Irish section heading", () => {
  const brand = { id: "guinness", label: "Guinness" };
  for (const method of ["draught", "On tap", "Keg", "Cask", "draft"]) {
    for (const detail of [{ package: method, servingSize: undefined, originalServing: null },
      { originalServing: method }, { servingSize: method }]) {
      const row = iePriceRow({ ...sourcePint, sourceSection: "Draught and bottles", ...detail })!;
      expect(currentBaseListedPint([row])?.assumedPint, JSON.stringify(detail)).toBe(true);
      expect(localMenuPint(row.venueId, [row], brand)?.assumedPint).toBe(true);
      const menu = basePubMenu(row.venueId, [row]);
      expect(menuBasketItems(row.venueId, [], menu)[0]?.serving).toBe("Pint, assumed");
    }
  }
  for (const pack of ["can", "Bottle", "330ml can", "Draught and bottles"]) {
    const item = iePriceRow({ ...sourcePint, sourceSection: "Draught", package: pack,
      originalServing: null, servingSize: undefined })!;
    expect(item.assumedPint).toBeUndefined();
    expect(currentBaseListedPint([item])).toBeNull();
  }
});

it("does not let a later restricted quote supersede the same comparable Irish pint", () => {
  const menu = iePriceRow(sourcePint)!;
  const restricted = { ...menu, priceGbp: 6, observedAt: "2026-12-26", menuOnly: true as const };
  for (const readings of [[menu, restricted], [restricted, menu]]) {
    expectIrishQuote(readings, 7);
    expect(menuBasketItems(menu.venueId, [], basePubMenu(menu.venueId, readings))[0]?.unitPence).toBe(700);
  }
});

it("keeps a zero alcohol beer with the Irish menu and out of the ordinary brand comparison", () => {
  for (const drinkLabel of ["Guinness Zero Alcohol", "Heineken Zero-Alcohol", "Guinness 0.0", "Cronins 0.0"]) {
    const row = iePriceRow({ ...sourcePint, drinkLabel, category: "alcohol-free",
      originalServing: null, servingSize: undefined })!;
    const drinks = basePubMenu(row.venueId, [row]);
    expect(drinks[0]?.provenance.assumedPint, drinkLabel).toBe(true);
    expect(menuBasketItems(row.venueId, [], drinks)[0]?.serving).toBe("Pint, assumed");
    expect(beerMenuPints(drinks)).toEqual([]);
    expect(currentBaseListedPint([row])).toBeNull();
    expect(localMenuPint(row.venueId, [row], { id: "guinness", label: "Guinness" })).toBeNull();
  }
});

it("keeps restricted pours as printed, including a missing measure or a fraction", () => {
  for (const servingSize of ["Not stated", "2/3", "1/3", "½ pint", "Pint can", "Bottle", "Bottle or can", "440ml"]) {
    const raw = { ...sourcePint, menuOnly: true, servingSize };
    const row = iePriceRow(raw);
    expect(row, servingSize).toMatchObject({ menuOnly: true, servingSize });
    const drinks = basePubMenu(sourcePint.venueId, [row!]);
    expect(drinks.map((d) => d.servingSize)).toEqual([servingSize]);
    expect(menuBasketItems(sourcePint.venueId, [], drinks)[0]?.serving).toBe(servingSize);
    expect(currentBaseListedPint([row!])).toBeNull();
    expect(localMenuPint(sourcePint.venueId, [row!], { id: "guinness", label: "Guinness" })).toBeNull();
  }
});

it("preserves an explicit pint in a glass without treating every glass as a pint", () => {
  for (const servingSize of ["1/2 Pint", "½ Pint", "Half pint"]) {
    const half = iePriceRow({ ...sourcePint, drinkLabel: "Guinness Glass", sourceSection: "Draught", servingSize });
    expect(half?.servingSize).toBe(servingSize);
    expect(currentBaseListedPint([half!])).toBeNull();
  }
  for (const originalServing of ["Pint", "568 ml", "1 pt"]) {
    const row = iePriceRow({ ...sourcePint, package: "Glass", originalServing })!;
    expect(row.servingSize).toBe(originalServing + " (Glass)");
    expectIrishQuote([row], 7);
  }
  for (const originalServing of ["330ml", "Half pint", "Glass", null]) {
    const row = iePriceRow({ ...sourcePint, package: "Glass", originalServing })!;
    expect(currentBaseListedPint([row])).toBeNull();
  }
});

it("withholds an Irish payment restriction in the label even without a separate terms field", () => {
  for (const qualifier of [
    "cash payment", "card payments", "contactless payments", "pay with cash", "pay by card",
    "pay in cash", "paid in cash", "paying in cash", "payable in cash", "pay using a card", "pay via the app",
  ]) {
    expectNoOrdinaryOffer([{ ...sourcePint, drinkLabel: "Guinness (" + qualifier + ")" }]);
  }
});

it("keeps an Irish restriction from the source through price selection", () => {
  const eligible = iePriceRow(sourcePint)!;
  const restricted = iePriceRow({ ...sourcePint, menuOnly: true, priceEur: 6, observedAt: "2026-12-26" })!;
  expect(restricted.menuOnly).toBe(true);
  expect(currentBaseListedPint([restricted])).toBeNull();
  const brand = { id: "guinness", label: "Guinness" };
  expect(localMenuPint(sourcePint.venueId, [restricted], brand)).toBeNull();
  for (const rows of [[eligible, restricted], [restricted, eligible]]) expectIrishQuote(rows, 7);
});

it("separates restricted Irish receipts from regular pint copies", () => {
  const inferred = { ...sourcePint, originalServing: null };
  const restricted = { ...sourcePint, menuOnly: true };
  for (const pair of [[inferred, restricted], [restricted, inferred]]) {
    const rows = irishPricesByVenue(pair).get(sourcePint.venueId)!;
    expect(rows).toHaveLength(2);
    expect(currentBaseListedPint(rows)?.assumedPint).toBe(true);
    expect(basePubMenu(sourcePint.venueId, rows)[0]?.provenance.assumedPint).toBe(true);
  }
});

it.each(["330 ml bottle", "500ml can", "bottle", "330ml (can)"])(
  "preserves a recorded %s even if an Irish serving field remained unresolved", (pack) => {
    for (const originalServing of [null, "unknown", undefined]) {
      const value = { ...sourcePint, servingSize: undefined, originalServing, package: pack };
      const row = iePriceRow(value)!;
      const menu = basePubMenu(row.venueId, [row]);
      expect(row.assumedPint).toBeUndefined();
      expect(row.servingSize).toBe(pack);
      if (/\d/.test(pack)) expect(iePriceRow({ ...value, servingSize: "Pint" })?.servingSize).toBe(pack);
      expect(menu[0]?.servingSize).toBe(pack);
      expect(menuBasketItems(row.venueId, [], menu)[0]?.serving).toBe(pack);
      expect(currentBaseListedPint([row])).toBeNull();
    }
  },
);

it("prefers the complete item measure when the other Irish fields name a matching container", () => {
  for (const [measure, pack] of [
    ["Bottle", "330 ml bottle"], ["Bottle", "Bottle (0.33 l)"], ["330ml", "33cl Bottle"],
    ["Can", "440 ml can"], ["Can", "Can 50cl"], ["500ml", "500ml can"],
  ] as const) {
    for (const extra of [{}, { originalServing: null }, { originalServing: measure }]) {
      const raw = { ...sourcePint, servingSize: measure };
      const before = iePriceRow(raw)!;
      const next = iePriceRow({ ...raw, ...extra, package: pack })!;
      expect(next.servingSize, pack).toBe(pack);
      const menu = basePubMenu(next.venueId, [next]);
      expect(menu[0]?.id).toBe(basePubMenu(next.venueId, [before])[0]?.id);
      expect(menuBasketItems(next.venueId, [], menu)[0]?.serving).toBe(pack);
      expect(currentBaseListedPint([next])).toBeNull();
    }
  }
});

it("checks offer terms in Irish serving fields before projecting a single item", () => {
  for (const terms of [
    { package: "Draught (members only)" }, { originalServing: "Pint with a meal" },
    { servingSize: "Pint (2 for 1)" }, { package: "3 cans for €8" },
    { sourceSection: "Happy Hour", package: "Draught" },
  ]) expectNoOrdinaryOffer([{ ...sourcePint, priceEur: 4.50, originalServing: null, ...terms }]);
});

it("recognises numbered beer names without permitting a pack price", () => {
  for (const drinkLabel of ["Wadworth 6X", "Wadworth 6x", "Wadworth 6X Bitter"]) {
    const item = iePriceRow({ ...sourcePint, drinkLabel })!;
    expect(item).not.toBeNull();
    expect(currentBaseListedPint([item])?.priceGbp).toBe(7);
  }
  // A bare two-character label can stay on the menu without qualifying as a headline.
  const short = iePriceRow({ ...sourcePint, drinkLabel: "6X" })!;
  expect(basePubMenu(short.venueId, [short])[0]?.name).toBe("6X");
  expect(currentBaseListedPint([short])).toBeNull();
  expectNoOrdinaryOffer([{ ...sourcePint, drinkLabel: "Peroni 6x pint" }]);
  expectNoOrdinaryOffer([{ ...sourcePint, drinkLabel: "Wadworth 6X 2 for 1" }]);
});

it("does not read the zeroes in a beer name as a group price", () => {
  const source = { ...sourcePint, category: "alcohol-free", drinkLabel: "HEINEKEN 00 - Pint", priceEur: 6.70 };
  const listed = iePriceRow(source);
  expect(listed).not.toBeNull();
  expect(basePubMenu(source.venueId, [listed!])[0]?.priceGbp).toBe(6.70);
  expect(currentBaseListedPint([listed!])).toBeNull();
});

it.each(["5 p.m. onwards", "5 P. M.", "11.30 a.m.", "17h00 onwards", "5pm to close", "17:00", "after work"])(
  "keeps the timed Guinness price %s out of the ordinary menu", (when) => {
    expectNoOrdinaryOffer([{ ...sourcePint, drinkLabel: `Guinness (${when})`, priceEur: 6 }]);
  },
);

it.each([
  { sourceSection: "6X PINTS" }, { drinkLabel: "Guinness 6X pints" }, { sourceSection: "With a valid room key" },
  { sourceSection: "Early Bird" }, { sourceSection: "Pre theatre menu" }, { sourceSection: "Booking required" },
  { sourceSection: "All pints 16:00 to 19:00" }, { sourceSection: "Weeknight specials" },
  { sourceSection: "Daily 17.00–19.00" }, { sourceSection: "5 – 7 pm" }, { sourceSection: "Draught – w/food" },
  { drinkLabel: "Heineken w/ meal" }, { sourceSection: "17h00 - 19h00" }, { sourceSection: "17-19" },
  { sourceSection: "2-course set menu" }, { sourceSection: "Included in a package" },
  { sourceSection: "Residents’ prices" }, { sourceSection: "Limited time" }, { sourceSection: "On presentation of ID" },
  { sourceSection: "Weeknight specials after 6" }, { sourceSection: "For guests paying by card" },
  { originalServing: "Pint with room key" }, { package: "Show hotel room card" },
  { drinkLabel: "Guinness (residents rate)" }, { sourceSection: "Draught (staff rate)" },
  { servingSize: "Pint for hotel guests" }, { sourceSection: "Club card holders" },
])("holds Irish multipacks and restricted rates for review: %j", (fields) => {
  const source = { ...sourcePint, priceEur: 4.5, ...fields };
  expect(iePriceRow(source)).toBeNull();
  expectNoOrdinaryOffer([source]);
});

it("keeps access, time and multiple-item restrictions out of ordinary pints", () => {
  for (const sourceSection of [
    "During live matches", "While the match is on", "Match nights", "Live games", "Kick-off to final whistle",
    "2 pints for €8", "Three pints for 12", "6 bottles for €23", "Two cocktails for one",
    "2 x Guinness €8", "Buy two get one free", "Happy hour 17-19", "2 pints €8",
    "With valid event ticket", "Ticket holders", "Show your wristband", "On presentation of a valid pass",
    "Pint × 2 €8", "Pintx2", "Guinness x 2", "Pints x two", "Drinks ×3", "2 × drinks", "Pints for two",
  ]) {
    const offer = { ...sourcePint, sourceSection, priceEur: 8 };
    expect(iePriceRow(offer), sourceSection).toBeNull();
    expectNoOrdinaryOffer([offer]);
  }
  expect(iePriceRow({ ...sourcePint, sourceSection: "Draught", drinkLabel: "Wadworth 6X" })).not.toBeNull();
});

it("does not erase invalid restrictions or printed sizes on numbered Irish columns", () => {
  for (const fields of [
    { menuOnly: "true" }, { menuOnly: 1 }, { menuOnly: null }, { menuOnly: false },
    { priceColumn: null }, { priceColumn: 0 }, { priceColumn: "1" }, { priceColumn: -1 }, { priceColumn: 1.1 },
    { priceColumn: 1, originalServing: "Half pint" }, { priceColumn: 2, originalServing: "330ml" },
    { priceColumn: 1, servingSize: "Pint" }, { priceColumn: 1, package: "500ml bottle" },
  ]) {
    const source = { ...sourcePint, servingSize: "unknown", priceEur: 6, ...fields };
    expect(iePriceRow(source), JSON.stringify(fields)).toBeNull();
    expectNoOrdinaryOffer([source]);
  }
});

it("charges only the chosen Irish serving when two prices share an older rating", () => {
  const id = sourcePint.venueId;
  const actual = { ...sourcePint, priceEur: 7 };
  for (const originalServing of ["330ml bottle", "Half pint", "440ml can"]) {
    const other = { ...sourcePint, originalServing, priceEur: 7.9 };
    for (const pair of [[actual, other], [other, actual]]) {
      const rows = irishPricesByVenue(pair).get(id)!;
      const menu = basePubMenu(id, rows);
      expect(menu).toHaveLength(2);
      const basket = menuBasketItems(id, [], menu);
      expect(basket).toHaveLength(2);
      for (const choice of basket) {
        const subtotal = menuBasketSubtotalPence(basket, { [choice.id]: 1 });
        expect(subtotal).toBe(choice.serving === "Pint" ? 700 : 790);
      }
      expect(new Set(menu.map((drink) => drink.id)).size).toBe(1);
      expect(new Set(menu.map(drinkMenuKey)).size).toBe(2);
      const earlier = iePriceRow({ ...sourcePint, drinkLabel: "Guinness (Pint)", observedAt: "2026-06-10" })!;
      const oldId = basePubMenu(id, [earlier])[0]!.id;
      const withHistory = basePubMenu(id, [...rows, earlier]);
      expect(withHistory.filter((item) => item.previousRatings?.some((ref) => ref.id === oldId))
        .map((item) => item.servingSize)).toEqual(["Pint"]);
    }
  }
});

it("detects Irish promotions on non-beer items and sports-day headings", () => {
  for (const detail of [
    { category: "other", drinkLabel: "Rockshore Cider €1 off" },
    { category: "cider", drinkLabel: "Orchard Thieves 50c off" },
    { category: "alcohol-free", drinkLabel: "Guinness 0.0 (members only)" },
    { category: "cocktail", drinkLabel: "Two for one Mojito" },
    { category: "wine", drinkLabel: "Sauvignon Blanc with a meal" },
    { sourceSection: "Match day prices" }, { sourceSection: "Match-day prices" },
    { sourceSection: "Matchday" }, { sourceSection: "Game day offers" },
  ]) {
    const source = { ...sourcePint, ...detail };
    expect(iePriceRow(source), JSON.stringify(detail)).toBeNull();
    expectNoOrdinaryOffer([source]);
  }
});

it("keeps regular Irish drink names and package-only sections together with their evidence", () => {
  for (const [category, drinkLabel] of [
    ["gin", "MON CHÉRI"], ["vodka", "After 8"], ["cocktail", "Sun Kissed"],
  ]) {
    expect(iePriceRow({ ...sourcePint, category, drinkLabel })).toMatchObject({ drinkLabel });
  }
  for (const sourceSection of ["Bottles only", "Cans only", "Bottled beer only"]) {
    const row = iePriceRow({ ...sourcePint, sourceSection, originalServing: null });
    expect(row).not.toBeNull();
    expect(row?.servingSize).toBe(sourceSection.startsWith("Can") ? "can" : "bottle");
    expect(currentBaseListedPint([row!])).toBeNull();
    expect(basePubMenu(sourcePint.venueId, [row!])).toHaveLength(1);
  }
});

it("accepts a stated Irish pint of After Hours Pale Ale below two euro and still checks its terms", () => {
  const source = { ...sourcePint, drinkLabel: "After Hours Pale Ale", priceEur: 1.95 };
  const stated = iePriceRow(source)!;
  expect(currentBaseListedPint([stated])?.priceGbp).toBe(1.95);
  expect(currentBaseListedPint([iePriceRow({ ...source, originalServing: null })!])).toBeNull();
  expectNoOrdinaryOffer([{ ...source, drinkLabel: "After Hours Pale Ale after 8pm" }]);
  expectNoOrdinaryOffer([{ ...source, sourceSection: "Members only" }]);
});

function expectNoOrdinaryOffer(quotes: Record<string, unknown>[]) {
  const id = sourcePint.venueId;
  const snapshot = JSON.stringify(quotes);
  const list = (items: Record<string, unknown>[]) => irishPricesByVenue(items).get(id) ?? [];
  const rows = list(quotes);
  const menu = basePubMenu(id, rows);
  expect(menu).toEqual([]);
  expect(menuBasketItems(id, [], menu)).toEqual([]);
  const page = renderToStaticMarkup(createElement(DrinkPricesSection, {
    prices: { status: "ready", rows }, currency: "EUR",
  }));
  expect(page).not.toMatch(/€\d+\.\d\d/);
  expect(currentBaseListedPint(rows)).toBeNull();
  expect(localMenuPint(id, rows, { id: "guinness", label: "Guinness" })).toBeNull();
  for (const entries of [[sourcePint, ...quotes], [...quotes, sourcePint]]) {
    const clean = list(entries);
    expectIrishQuote(clean, 7);
    expect(menuBasketItems(id, [], basePubMenu(id, clean)).map((p) => p.unitPence)).toEqual([700]);
  }
  expect(JSON.stringify(quotes)).toBe(snapshot);
}

it("keeps Irish conditions out of ordinary menus even when prices have numbered columns", () => {
  for (const restriction of [
    { sourceSection: "Happy Hour" }, { conditional: true }, { offer: "Two for one" },
    { terms: "From 6pm" }, { conditions: "With any meal" }, { drinkLabel: "Guinness €1 off" },
  ]) {
    const prices = [1, 2].map((priceColumn) => ({
      ...sourcePint, ...restriction, priceColumn, priceEur: priceColumn + 2, servingSize: "unknown",
      observedAt: "2026-12-26", originalServing: null, menuOnly: true,
    }));
    expectNoOrdinaryOffer(prices);
    expectNoOrdinaryOffer([prices[0]!]);
    expectNoOrdinaryOffer([prices[1]!]);
  }
});

it("keeps euro discounts and other restricted Irish prices out of ordinary pints", () => {
  for (const priceEur of [1.95, 6]) {
    for (const terms of [
      { terms: "€1 off" }, { sourceSection: "50c OFF" }, { drinkLabel: "Guinness €1.50 off" },
      { conditions: "Two for €8" }, { sourceSection: "Happy-hour specials" }, { terms: "On match days" },
    ]) {
      const quote = { ...sourcePint, priceEur, ...terms, observedAt: "2026-12-26" };
      expect(iePriceRow(quote), JSON.stringify(terms)).toBeNull();
      expectNoOrdinaryOffer([quote]);
    }
  }
  const afterHours = iePriceRow({ ...sourcePint, drinkLabel: "After Hours Pale Ale" })!;
  expect(currentBaseListedPint([afterHours])?.priceGbp).toBe(7);
});

it("accepts a printed count of one Irish pint in both the pin and exact search", () => {
  const id = sourcePint.venueId;
  const older = iePriceRow({ ...sourcePint, priceEur: 6 })!;
  for (const priceEur of [1.95, 7]) {
    for (const originalServing of ["1 pint", "1 Pint", "1  pint", "1pint", "1 PT", "568 ml"]) {
      const source = { ...sourcePint, originalServing, priceEur, observedAt: "2026-12-26" };
      const newer = iePriceRow(source)!;
      expect(newer.servingSize).toBe(originalServing);
      for (const pair of [[older, newer], [newer, older]]) {
        expectIrishQuote(pair, priceEur);
        expect(basePubMenu(id, pair)[0]?.servingSize).toBe(originalServing);
        expect(localMenuPint(id, pair, { id: "guinness", label: "Guinness" })?.servingSize).toBe(originalServing);
      }
    }
  }
  expect(iePriceRow({ ...sourcePint, originalServing: "2 pints" })).toBeNull();
  for (const originalServing of ["1/2 pint", "1 pint bottle", "1 pint + shot"]) {
    const row = iePriceRow({ ...sourcePint, originalServing })!;
    expect(currentBaseListedPint([row])).toBeNull();
  }
});

it("shows both unresolved Irish columns without inferring a pint for either", () => {
  const id = sourcePint.venueId;
  const quotes = [1, 2].map((priceColumn) => ({
    ...sourcePint, priceColumn, priceEur: 3.5 * priceColumn, servingSize: "unknown", originalServing: null,
  }));
  for (const pair of [quotes, quotes.slice().reverse()]) {
    const rows = irishPricesByVenue(pair).get(id)!;
    expect(rows.map((r) => r.priceColumn)).toEqual(pair.map((r) => r.priceColumn));
    expect(rows.every((r) => !r.assumedPint && r.servingSize === "unknown" && r.menuOnly)).toBe(true);
    expect(currentBaseListedPint(rows)).toBeNull();
    expect(localMenuPint(id, rows, { id: "guinness", label: "Guinness" })).toBeNull();
    const menu = basePubMenu(id, rows);
    expect(menu.map((p) => [p.priceGbp, p.servingSize])).toEqual([
      [3.5, "Price 1 · size not stated"], [7, "Price 2 · size not stated"],
    ]);
    expect(menuBasketItems(id, [], menu).map((i) => i.unitPence)).toEqual([350, 700]);
  }
});

it("honours a printed Irish pint over conflicting default flags and an inferred copy", () => {
  for (const priceEur of [1.95, 6]) {
    const other = { ...sourcePint, priceEur, originalServing: null, assumedPint: true, sizeBasis: "user-default-pint" };
    for (const originalServing of ["568 ml", "1 pt", "Pint", " 568ml "]) {
      const printed = { ...other, originalServing };
      for (const pair of [[printed], [other, printed], [printed, other]]) {
        const rows = irishPricesByVenue(pair).get(sourcePint.venueId)!;
        expect(rows).toHaveLength(1);
        const [item] = basePubMenu(sourcePint.venueId, rows);
        expect(item?.servingSize).toBe(originalServing.trim());
        expect(item?.provenance.assumedPint).toBeUndefined();
        expectIrishQuote(rows, priceEur);
      }
    }
  }
});

it("does not publish conditional Irish prices as ordinary single pints", () => {
  for (const priceEur of [1.95, 6]) {
    for (const terms of [
      { sourceSection: "Happy Hour" }, { sourceSection: "BEER - 2 FOR 1" },
      { sourceSection: "Student nights" }, { sourceSection: "Members' prices" },
      { conditional: true }, { offer: true }, { conditions: "With any meal" },
      { terms: "Monday to Friday" }, { drinkLabel: "Guinness (with food)" },
    ]) {
      const quote = { ...sourcePint, ...terms, priceEur, observedAt: "2026-12-26" };
      expect(iePriceRow(quote), JSON.stringify(terms)).toBeNull();
      expectNoOrdinaryOffer([quote]);
    }
  }
  const standard = iePriceRow({ ...sourcePint, sourceSection: "Draught beer", priceEur: 1.95 })!;
  expectIrishQuote([standard], 1.95);
});
