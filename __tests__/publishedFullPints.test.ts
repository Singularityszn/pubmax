import { expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DrinkPricesSection, pintsOutsideMenu } from "@/app/pubs/[id]/DrinkPricesSection";
import { basePubMenu } from "@/lib/harvestOverlayPrices.server";
import { parseUkBaseRestoreResponse } from "@/components/map/pubmap/useUkBaseStreaming";
import { beerMenuPints } from "@/lib/beerPagePints";
import { isBeerPintBundleRow, isRecordedPintPrice } from "@/lib/beerPintServing";
import { bundleHuntPints } from "@/lib/cheapestHunt";
import { readCheapestPintPub } from "@/lib/harvest/cheapestPint";
import { iePriceBundleRowsFor } from "@/lib/iePriceBundle.server";
import { iePriceRow, irishPricesByVenue } from "@/lib/iePriceRow";
import { drinkFromPriceUpdate, isValidDrinkPriceUpdate } from "@/lib/drinkPriceUpdates";
import { localMenuPint } from "@/lib/localBeerPints.server";
import { menuBasketItems } from "@/lib/menuBasket";
import { menuServingLabel } from "@/lib/menuServingLabel";
import { venueDisplayMenuUpdates } from "@/lib/venuePriceUpdates";
import { runtimeBundlePricesForCategory } from "@/lib/runtimeBundlePrices";
import { applySlimListingPrices } from "@/lib/slimListedPints";
import { currentBaseListedPint } from "@/lib/ukBasePublishedPrices";
import { parseUkBaseShard, ukBasePubsToGeoJSON } from "@/lib/ukBasePubs";
import { ukBaseListedPintsMatchShard } from "@/lib/ukBaseListedPrice.mjs";
import { type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import type { SlimVenue } from "@/lib/venuesSlim";

const item: UkPriceBundleRow = {
  venueId: "venue-1mgvg3y", name: "The Great Harry", category: "beer",
  priceGbp: 1.79, drinkLabel: "Ruddles County", servingSize: "Pint",
  standing: "listed", lane: "listing-site", publisher: "Cheapest Pint",
  sourceUrl: "https://www.cheapestpint.uk/pub/the-great-harry-(wetherspoon),-7-9-wellington-st,-london,-england-se18-6hl,-uk",
  observedAt: "2024-09-14", basis: null, sampleSize: null,
};

function hunt(row: UkPriceBundleRow) {
  return bundleHuntPints(new Map([[row.venueId, [row]]]), () => ({
    cityId: "london", placeName: "London", pubName: item.name, point: null,
    address: "7-9 Wellington Street, Woolwich, London SE18 6HL",
  }));
}

it.each(["Pint", "568 ml", "568ml"])("carries a stated %s below £2 through both maps and the cheapest results", (servingSize) => {
  const row = { ...item, servingSize };
  expect(currentBaseListedPint([row])?.priceGbp).toBe(1.79);
  expect(isRecordedPintPrice(row)).toBe(true);
  const pub = { id: row.venueId, kind: "pub" } as SlimVenue;
  applySlimListingPrices([pub], [row]);
  expect(pub).toMatchObject({ cheapestPrice: 1.79, cheapestPint: "Ruddles County", bundlePint: true });
  expect(hunt(row)).toMatchObject([{ priceGbp: 1.79, drinkLabel: "Ruddles County" }]);
});

it("never promotes an inferred measure, conflicting label, conditional offer or unsupported source below £2", () => {
  for (const change of [
    { servingSize: undefined }, { servingSize: "unknown" }, { servingSize: "Draught" },
    { servingSize: "Half pint" }, { servingSize: "1/3 pint" }, { servingSize: "330ml" },
    { drinkLabel: "Bud Light 330ml" }, { drinkLabel: "Guinness 0.0%" }, { drinkLabel: "Thatchers cider" },
    { drinkLabel: "Bud Light (student price)" }, { drinkLabel: "Bud Light until 6pm" },
    { drinkLabel: "Bud Light (with food)" }, { drinkLabel: "Lager after 8pm" },
    { drinkLabel: "Lager 5-7pm" }, { drinkLabel: "Lager 16:00–18:00" }, { drinkLabel: "Pint with burger" },
    { drinkLabel: "Monday special lager" }, { drinkLabel: "Carling (members only)" },
    { drinkLabel: "Bud Light happy hour" }, { drinkLabel: "Members only lager" },
    { drinkLabel: "Lager 2-for-1" }, { drinkLabel: "Lager (with any main course)" },
    { drinkLabel: "Lager (Mon-Fri)" }, { drinkLabel: "Lager (with voucher)" },
    { drinkLabel: "Bud Light (with the app)" }, { drinkLabel: "Lager via our app" },
    { drinkLabel: "Lager (50% off)" }, { drinkLabel: "Lager (half price)" },
    { drinkLabel: "Lager (with code SAVE)" }, { drinkLabel: "Lager with any full price meal" },
    { standing: "estimate" as const }, { drinkLabel: "" }, { drinkLabel: "Beer 2 for £3" },
    { sourceUrl: null }, { sourceUrl: "not a URL" }, { publisher: null },
    { priceGbp: 0 }, { priceGbp: -1 }, { priceGbp: 1.999 }, { priceGbp: 12.01 },
  ]) {
    const row = { ...item, ...change };
    expect(runtimeBundlePricesForCategory([row], "beer").listed, JSON.stringify(change)).toBeNull();
    expect(isRecordedPintPrice(row), JSON.stringify(change)).toBe(false);
    expect(hunt(row), JSON.stringify(change)).toEqual([]);
  }
});

it("leaves the UK report unchanged when a volume contains extra spaces", () => {
  const row = { ...item, venueId: "venue-uk-w237752111", drinkLabel: "Guinness", priceGbp: 5.7, observedAt: "2026-12-25" };
  const report = { name: "Guinness", price: 6, receipt: { observedOn: "2026-11-01", publisher: null } };
  expect(pintsOutsideMenu([{ ...row, servingSize: "568  ml" }], [report])).toEqual([report]);
  expect(pintsOutsideMenu([{ ...row, servingSize: "568 ml" }], [report])).toEqual([]);
});

it("keeps UK cider reports separate when the operator's size is abbreviated", () => {
  const cider = { ...item, category: "other", drinkLabel: "Inch’s Cider", observedAt: "2026-12-25", priceGbp: 6.5 };
  for (const price of [6.5, 6.9]) {
    const report = { name: "Inch’s Cider", price, receipt: { observedOn: "2026-11-01", publisher: null } };
    for (const servingSize of ["pt", "1 pt", "568  ml", "Half", "Pint bottle"]) {
      expect(pintsOutsideMenu([{ ...cider, servingSize }], [report])).toEqual([report]);
    }
    for (const servingSize of ["Pint", "568 ml"]) {
      expect(pintsOutsideMenu([{ ...cider, servingSize }], [report])).toEqual([]);
    }
  }
});

it("recognises the Irish printed pint before or after the product and keeps the chosen name", () => {
  const id = "venue-ie-n5023210251";
  const brand = { id: "guinness", label: "Guinness" };
  const source = {
    venueId: id, name: "Whitethorn Bar", host: "moycarnlodge.ie", sourceUrl: "https://moycarnlodge.ie/menus/",
    category: "beer", drinkLabel: "Pt. Guinness", servingSize: "pint", priceEur: 5.8, observedAt: "2026-12-25",
  };
  const readings = [source,
    { ...source, drinkLabel: "Gl. Guinness", servingSize: "half-pint", priceEur: 3.5 },
    { ...source, drinkLabel: "Pt. Guinness 0.0", category: "alcohol-free", priceEur: 5.6 },
    { ...source, drinkLabel: "Pt. Rockshore Cider", priceEur: 6.3 },
  ];
  const rows = irishPricesByVenue(readings).get(id)!;
  expect(basePubMenu(id, rows)).toHaveLength(4);
  expect(localMenuPint(id, rows, brand)).toMatchObject({ priceGbp: 5.8, name: "Pt. Guinness" });
  expect(currentBaseListedPint(rows)?.priceGbp).toBe(5.8);
  expect(localMenuPint(id, rows.slice(1), brand)).toBeNull();
  expect(currentBaseListedPint(rows.slice(1))).toBeNull();
  for (const drinkLabel of ["Pt. Guinness", "Guinness(Pint)", "Guinness (Pint)", "Guinness (pt.)"]) {
    const marked = iePriceRow({ ...source, drinkLabel })!;
    const newer = iePriceRow({ ...source, drinkLabel: "Guinness", priceEur: 7, observedAt: "2026-12-26" })!;
    expect(localMenuPint(id, [marked], brand)?.priceGbp).toBe(5.8);
    for (const choices of [[marked, newer], [newer, marked]]) {
      expect(basePubMenu(id, choices).map((p) => p.priceGbp)).toEqual([7]);
      expect(currentBaseListedPint(choices)?.priceGbp).toBe(7);
      expect(localMenuPint(id, choices, brand)?.priceGbp).toBe(7);
    }
    const uk = { ...marked, venueId: "venue-uk-n5023210251" };
    expect(localMenuPint(uk.venueId, [uk], brand)).toBeNull();
  }
});

it("shows one full Guinness reading at Guy’s Bar while preserving physical servings and raw receipt IDs", () => {
  const id = "venue-ie-n1809978651";
  const original = {
    venueId: id, host: "guysbarclifden.com", sourceUrl: "https://guysbarclifden.com/drinks-menu",
    category: "beer", drinkLabel: "Guinness", servingSize: "pint", priceEur: 6.5, observedAt: "2026-12-25",
  };
  const other = { ...original, drinkLabel: "Guinness(Pint)", observedAt: "2026-12-25T14:49:09.096Z" };
  for (const pair of [[original, other], [other, original]]) {
    const rows = irishPricesByVenue(pair).get(id)!;
    expect(rows).toHaveLength(2);
    const ratings = rows.map((row) => basePubMenu(id, [row])[0]!.id);
    expect(new Set(ratings).size).toBe(2);
    const menu = basePubMenu(id, rows);
    expect(menu).toHaveLength(1);
    expect(ratings).toContain(menu[0]?.id);
    expect(menuBasketItems(id, [], menu).map((item) => item.unitPence)).toEqual([650]);
    const page = renderToStaticMarkup(createElement(DrinkPricesSection, {
      prices: { status: "ready", rows }, currency: "EUR",
    }));
    expect(page.match(/€6\.50/g)).toHaveLength(1);
  }
});

const galwayPint = {
  venueId: "venue-ie-n9953660243", host: "anpucan.ie", sourceUrl: "https://anpucan.ie/wp-content/uploads/2026/09/Drinks-menu-0926.pdf",
  category: "beer", sourceSection: "DRAUGHT", observedAt: "2026-12-29", drinkLabel: "Guinness", priceEur: 1.95,
};

it("finds the An Púcán Coors Light draught price without substituting its cheaper bottle", () => {
  const brand = { id: "coors", label: "Coors" };
  const source = { ...galwayPint, drinkLabel: "Coors Light" };
  const rows = irishPricesByVenue([
    { ...source, priceEur: 7.8, servingSize: "Pint", assumedPint: true, originalServing: null, sizeBasis: "user-default-pint" },
    { ...source, priceEur: 6.5, servingSize: "Bottle", sourceSection: "BOTTLES" },
    { ...source, priceEur: 5.5, servingSize: "Pint", drinkLabel: "Coors Light 0.0" },
  ]).get(source.venueId)!;
  expect(localMenuPint(source.venueId, rows, brand)).toMatchObject({
    name: "Coors Light", priceGbp: 7.8, assumedPint: true,
  });
  expect(localMenuPint(source.venueId, rows.filter((row) => row.priceGbp !== 7.8), brand)).toBeNull();
});

it("uses a printed full pint in the package field when the serving fields have no measure", () => {
  for (const pack of ["568 ml", "568ml", "1 pt", "Pint", "PT", "1 pint"]) {
    const row = iePriceRow({ ...galwayPint, package: pack })!;
    expect(row.servingSize, pack).toBe(pack);
    expect(row.assumedPint).toBeUndefined();
    expect(currentBaseListedPint([row])?.priceGbp).toBe(1.95);
    expect(menuBasketItems(row.venueId, [], basePubMenu(row.venueId, [row]))[0]?.serving).toBe(pack);
  }
});

it("preserves a measured container and its rating when the original serving only confirms the volume", () => {
  for (const [servingSize, originalServing] of [
    ["330 ml bottle", "330 ml"], ["500ml can", "50cl"], ["Bottle (0.33 l)", "33cl"], ["Glass 250ml", "25cl"],
  ]) {
    const raw = { ...galwayPint, priceEur: 5, servingSize };
    const original = basePubMenu(raw.venueId, [iePriceRow(raw)!])[0]!;
    const row = iePriceRow({ ...raw, originalServing })!;
    expect(row.servingSize).toBe(servingSize);
    const menu = basePubMenu(row.venueId, [row]);
    expect(menu[0]?.id).toBe(original.id);
    expect(menuBasketItems(row.venueId, [], menu)[0]?.serving).toBe(servingSize);
    expect(currentBaseListedPint([row])).toBeNull();
  }
});

it("keeps an unrecognised qualification on a package or serving out of ordinary prices", () => {
  for (const field of ["package", "servingSize", "originalServing"]) {
    for (const value of ["Draught (for conference delegates)", "568 ml for season pass holders", "Bottle, gala attendees"]) {
      expect(iePriceRow({ ...galwayPint, servingSize: "Pint", [field]: value }), field).toBeNull();
    }
  }
  expect(iePriceRow({ ...galwayPint, package: "Draught", servingSize: "Pint" })?.priceGbp).toBe(1.95);
});

it("preserves the stated package when a legacy Irish receipt has unresolved size fields", () => {
  const brand = { id: "guinness", label: "Guinness" };
  for (const servingSize of [undefined, "unknown", "Pint", "Draught"]) {
    const raw = { ...galwayPint, servingSize, originalServing: "unknown" };
    const prior = iePriceRow(raw)!;
    expect(currentBaseListedPint([prior])).toBeNull();
    for (const pack of ["568 ml", "1 pt", "Pint", "330ml bottle", "Half pint"]) {
      const next = iePriceRow({ ...raw, package: pack })!;
      expect(next.servingSize).toBe(pack);
      expect(next.assumedPint).toBeUndefined();
      const price = /bottle|half/i.test(pack) ? undefined : 1.95;
      expect(currentBaseListedPint([next])?.priceGbp).toBe(price);
      expect(localMenuPint(next.venueId, [next], brand)?.priceGbp).toBe(price);
      const before = basePubMenu(prior.venueId, [prior])[0];
      const after = basePubMenu(next.venueId, [next]);
      expect(after[0]?.id).toBe(before?.id);
      expect(menuBasketItems(next.venueId, [], after)[0]?.serving).toBe(pack);
    }
  }
});

it("combines a stated measure with a stored glass, bottle or can across Irish drink categories", () => {
  for (const [category, drinkLabel, servingSize, unit] of [
    ["wine", "Pinot Grigio", "glass", "175 ml"],
    ["wine", "Pinot Grigio", "bottle", "75cl"],
    ["soft-drink", "Coca-Cola", "can", "330ml"],
    ["beer", "Guinness", "bottle", "330ml"],
  ] as const) {
    const source = { ...galwayPint, category, drinkLabel, servingSize, sourceSection: "Drinks", priceEur: 6 };
    const stored = iePriceRow(source)!;
    const oldMenu = basePubMenu(source.venueId, [stored]);
    expect(oldMenu).toHaveLength(1);
    for (const fields of [{ originalServing: unit }, { package: unit }]) {
      const row = iePriceRow({ ...source, ...fields })!;
      const menu = basePubMenu(row.venueId, [row]);
      expect(menu[0]?.servingSize).toBe(`${unit} (${servingSize})`);
      expect(menu[0]?.id).toBe(oldMenu[0]!.id);
      expect(menuBasketItems(row.venueId, [], menu)[0]?.serving).toBe(menu[0]?.servingSize);
      expect(row.assumedPint).toBeUndefined();
      expect(currentBaseListedPint([row])).toBeNull();
    }
  }
});

it("keeps guest and event conditions written in the Irish drink name out of the menu", () => {
  for (const label of ["Guinness (with hotel stay)", "Guinness for conference delegates",
    "Guinness with overnight accommodation", "Guinness for residents", "Guinness with room booking"]) {
    const raw = { ...galwayPint, drinkLabel: label, servingSize: "Pint" };
    expect(iePriceRow(raw), label).toBeNull();
    expect(irishPricesByVenue([raw]).size).toBe(0);
  }
  expect(iePriceRow({ ...galwayPint, category: "coffee", drinkLabel: "Americano – Espresso with Hot Water" })).not.toBeNull();
});

it("accepts Irish origins and house lists without accepting a price qualifier", () => {
  for (const sourceSection of [
    "THE BRIDGE CLASSICS", "Twisted Classics", "USA", "Midleton Distillery Premium Collection", "Japanese",
    "Spritzers", "Belgian", "German", "Whiskey Scottish", "Gin & Tonic", "Canadian Whiskey",
  ]) {
    const raw = { ...galwayPint, category: "whisky", drinkLabel: "Jameson", sourceSection, priceEur: 7 };
    expect(iePriceRow(raw), sourceSection).not.toBeNull();
    expect(iePriceRow({ ...raw, sourceSection: sourceSection + " 6pm to 8pm" })).toBeNull();
  }
  const whisky = { ...galwayPint, category: "whisky", drinkLabel: "Nikka from the barrel", priceEur: 9 };
  expect(iePriceRow(whisky)?.priceGbp).toBe(9);
  expect(iePriceRow({ ...whisky, drinkLabel: "Nikka from the barrel from €6" })).toBeNull();
});

it("keeps both parts of a printed pint bottle across Irish package fields and ratings", () => {
  for (const [servingSize, originalServing, expected] of [
    ["Pint Bottle", "Bottle", "Pint Bottle"], ["Pint Bottle", "Pint", "Pint Bottle"],
    ["Bottle", "Pint", "Pint (Bottle)"], ["Can", "1 pt", "1 pt (Can)"],
    ["568 ml can", "Can", "568 ml can"], ["Bottle", "568 ml", "568 ml (Bottle)"],
  ]) {
    const raw = { ...galwayPint, priceEur: 7.9, servingSize };
    const prior = basePubMenu(raw.venueId, [iePriceRow(raw)!])[0];
    const row = iePriceRow({ ...raw, originalServing })!;
    expect(row.servingSize).toBe(expected);
    expect(currentBaseListedPint([row])).toBeNull();
    const menu = basePubMenu(row.venueId, [row]);
    expect(menu[0]?.id).toBe(prior?.id);
    expect(menuBasketItems(row.venueId, [], menu)[0]?.serving).toBe(expected);
  }
});

it("does not transfer a default pint volume to a newly identified container", () => {
  for (const servingSize of ["Pint", "568 ml", "1 pt"]) {
    const inferred = { ...galwayPint, priceEur: 6, servingSize, originalServing: null,
      assumedPint: true, sizeBasis: "user-default-pint" };
    for (const pack of ["Bottle", "Can"]) {
      const raw = { ...inferred, package: pack };
      const row = iePriceRow(raw)!;
      expect(row.servingSize).toBe(pack);
      expect(row.assumedPint).toBeUndefined();
      expect(currentBaseListedPint([row])).toBeNull();
      expect(iePriceRow({ ...raw, originalServing: "568 ml" })?.servingSize).toBe(`568 ml (${pack})`);
    }
  }
});

it("checks multiword eligibility conditions as a whole even on a sole Irish listing", () => {
  const pub = { ...galwayPint, servingSize: "Pint", priceEur: 7 };
  for (const scope of ["NHS staff", "local public service workers", "hotel employees", "participating club members"]) {
    expect(iePriceRow({ ...pub, drinkLabel: `Guinness (for ${scope})` })).toBeNull();
  }
  expect(currentBaseListedPint([iePriceRow(pub)!])?.priceGbp).toBe(7);
});

it("keeps named Irish packages out of ordinary pint comparisons", () => {
  const original = {
    venueId: "venue-ie-n1809978651", host: "guysbarclifden.com", sourceUrl: "https://guysbarclifden.com/drinks-menu",
    category: "beer", drinkLabel: "Guinness", originalServing: null, priceEur: 5, observedAt: "2026-12-25",
  };
  for (const pack of ["Long Neck", "longneck", "Long-neck", "330ml Long Neck", "Pint bottle", "Stubby"]) {
    const row = iePriceRow({ ...original, package: pack })!;
    expect(row.assumedPint, pack).toBeUndefined();
    expect(currentBaseListedPint([row])).toBeNull();
    expect(basePubMenu(row.venueId, [row])[0]?.servingSize).toBe(pack);
  }
  for (const sourceSection of ["Long Neck", "Long-neck", "Beers (Long Neck)", "Draught & Long Neck", "Splits", "Beer by the glass", "Pints and glasses"]) {
    const row = iePriceRow({ ...original, sourceSection })!;
    expect(row.assumedPint, sourceSection).toBeUndefined();
    expect(currentBaseListedPint([row])).toBeNull();
  }
  const draught = iePriceRow({ ...original, sourceSection: "Draught" })!;
  expect(draught.assumedPint).toBe(true);
  expect(currentBaseListedPint([draught])).not.toBeNull();
  for (const pack of ["Long Neck", "Pint bottle", "Stubby"]) {
    const row = iePriceRow({ ...original, package: pack, originalServing: undefined, servingSize: "Pint" })!;
    expect(row.servingSize).toBe(pack);
    expect(currentBaseListedPint([row])).toBeNull();
  }
});

it("holds Irish multibuys even with a full pint column", () => {
  const original = {
    venueId: "venue-ie-n1809978651", host: "guysbarclifden.com", sourceUrl: "https://guysbarclifden.com/drinks-menu",
    category: "beer", drinkLabel: "Guinness", originalServing: null, priceEur: 5, observedAt: "2026-12-25",
  };
  for (const sourceSection of ["Four for €20", "Five for 25", "six for the price of five", "4 for €20"]) {
    expect(iePriceRow({ ...original, sourceSection, servingSize: "Pint" }), sourceSection).toBeNull();
  }
});

it("keeps the rating references for copies of the same receipt", () => {
  const venueId = "venue-ie-w237752111";
  const row = {
    venueId, host: "bridgest.ie", sourceUrl: "https://bridgest.ie/drinks.html",
    observedAt: "2026-12-25", category: "beer", drinkLabel: "Guinness", priceEur: 7,
  };
  const unsized = { ...row, servingSize: "unknown", originalServing: null };
  const stated = { ...row, servingSize: "568ml", originalServing: "568ml" };
  const newest = { ...row, drinkLabel: "Guinness Stout", servingSize: "pint", observedAt: "2026-12-26" };
  const singleIds = [unsized, stated, newest].map((x) => basePubMenu(venueId, [iePriceRow(x)!])[0]!.id);
  expect(new Set(singleIds).size).toBe(3);
  for (const inputs of [[unsized, stated], [stated, unsized], [unsized, stated, newest], [newest, stated, unsized]]) {
    const rows = irishPricesByVenue(inputs).get(venueId)!;
    const menu = basePubMenu(venueId, rows);
    expect(menu).toHaveLength(1);
    expect(menu[0]?.provenance.assumedPint).toBeUndefined();
    const allIds = [menu[0]!.id, ...(menu[0]!.previousRatings ?? []).map(({ id }) => id)];
    expect(allIds.sort()).toEqual(singleIds.slice(0, inputs.length).sort());
  }
});

it("treats a pint as volume and keeps packaged Irish beer off the pin", () => {
  const row = {
    venueId: "venue-ie-w237752111", host: "bridgest.ie", sourceUrl: "https://bridgest.ie/drinks.html",
    observedAt: "2026-12-25", category: "beer", drinkLabel: "Guinness", servingSize: "Pint",
  };
  for (const priceEur of [1.95, 6.9]) {
    for (const unit of ["Pint", "568 ml", "568ml", "1 pt", "PT", "1 pint"]) {
      const draught = iePriceRow({ ...row, priceEur, sourceSection: "Draught", package: unit })!;
      expect(currentBaseListedPint([draught])?.priceGbp, unit).toBe(priceEur);
      for (const sourceSection of ["BOTTLES", "Bottled Beer & Cider", "Cans", "Packaged", "Bottles & Cans"]) {
        const bottle = iePriceRow({ ...row, priceEur, sourceSection, package: unit })!;
        expect(currentBaseListedPint([bottle]), [priceEur, unit, sourceSection].join("/")).toBeNull();
        expect(localMenuPint(row.venueId, [bottle], { id: "guinness", label: "Guinness" })).toBeNull();
        expect(bottle.servingSize).toMatch(/bottle|can/i);
        expect(bottle.assumedPint).toBeUndefined();
        expect(basePubMenu(row.venueId, [bottle])[0]?.priceGbp).toBe(priceEur);
      }
    }
  }
});

it("lists unqualified packaged drinks under Alco-Pops but checks a restricted heading", () => {
  const source = {
    venueId: "venue-ie-w283771391", host: "bleedinghorse.ie", sourceUrl: "https://bleedinghorse.ie/drinks-menu/",
    observedAt: "2026-12-29", category: "other", drinkLabel: "WKD", servingSize: "330ml", priceEur: 6.5,
  };
  const plain = iePriceRow({ ...source, sourceSection: "Alco-Pops" })!;
  expect(plain).not.toBeNull();
  expect(basePubMenu(source.venueId, [plain])[0]?.name).toBe("WKD");
  expect(currentBaseListedPint([plain])).toBeNull();
  expect(iePriceRow({ ...source, sourceSection: "Alco-Pops with any main" })).toBeNull();
});

it("never promotes a conditional €1.95 Irish menu amount as a cheap pint", () => {
  const row = {
    venueId: "venue-ie-w237752111", host: "bridgest.ie", sourceUrl: "https://bridgest.ie/drinks.html",
    observedAt: "2026-12-25", category: "beer", drinkLabel: "Guinness", priceEur: 1.95, servingSize: "Pint",
  };
  const valid = iePriceRow({ ...row, sourceSection: "Beer on tap" })!;
  expect(currentBaseListedPint([valid])?.priceGbp).toBe(1.95);
  for (const fields of [
    { sourceSection: "With any starter" }, { sourceSection: "Minimum spend €20" },
    { sourceSection: "Concert attendees" }, { sourceSection: "On production of a cinema stub" },
    { sourceSection: "Pints – only for the first round" }, { sourceSection: "Thu 17.00 to 19.00" },
    { originalServing: "Pint with a starter" }, { package: "Draught subject to minimum purchase" },
    { drinkLabel: "Guinness when you dine" }, { drinkLabel: "Guinness (min spend €15)" },
  ]) {
    const offer = { ...row, ...fields };
    expect(iePriceRow(offer), JSON.stringify(fields)).toBeNull();
    expect(irishPricesByVenue([offer]).has(row.venueId)).toBe(false);
  }
});

it.each([
  ["Heineken", "Heineken Lager", 8.4, 7.6],
  ["Hop House 13", "Hop House 13 Lager", 7.6, 7.8],
  ["Beamish", "Beamish Irish Stout", 7.5, 6.8],
  ["Rockshore", "Rockshore Irish Lager", 7.8, 7.8],
  ["Smithwick's", "Smithwicks Red Ale", 6.5, 7.2],
] as const)("shows the Bleeding Horse's printed %s pint once and keeps the report's rating", (short, name, old, price) => {
  const venueId = "venue-ie-w283771391";
  const base = { venueId, category: "beer", servingSize: "Pint" };
  const report = iePriceRow({
    ...base, drinkLabel: short, priceEur: old, sourceType: "getpint", host: "www.getpint.ie",
    sourceUrl: "https://www.getpint.ie/pub/the-bleeding-horse-2", observedAt: "2026-06-26",
  })!;
  const published = iePriceRow({
    ...base, drinkLabel: name, priceEur: price, sourceType: "official_menu", host: "bleedinghorse.ie",
    sourceUrl: "https://bleedinghorse.ie/drinks-menu/", observedAt: "2026-12-29",
  })!;
  const [rating] = basePubMenu(venueId, [report]);
  for (const pair of [[report, published], [published, report]]) {
    const menu = basePubMenu(venueId, pair);
    expect(menu.map((x) => [x.name, x.priceGbp])).toEqual([[name, price]]);
    expect(menu[0]?.previousRatings).toContainEqual({ id: rating!.id, name: short });
    expect(currentBaseListedPint(pair)?.priceGbp).toBe(price);
    const glass = { ...published, servingSize: "Glass", priceGbp: 4.4 };
    expect(basePubMenu(venueId, [...pair, glass])).toHaveLength(2);
  }
});

it.each(["Coors", "Coors Lager"])("keeps distinct %s and Coors Light pints on the same menu", (regular) => {
  const official = iePriceRow({
    venueId: "venue-ie-n10926065352", host: "www.clanardcourt.ie", category: "beer", drinkLabel: "Coors",
    sourceUrl: "https://www.clanardcourt.ie/wp-content/uploads/2026/10/Baileys-Bar-Drinks-Menu-2026.pdf",
    sourceType: "official_menu", servingSize: "Pint", priceEur: 6.8, observedAt: "2026-12-29",
  })!;
  const directory = iePriceRow({
    venueId: official.venueId, host: "www.getpint.ie", category: "beer", drinkLabel: "Coors",
    sourceUrl: "https://www.getpint.ie/pub/baileys", sourceType: "getpint", servingSize: "Pint",
    priceEur: 7, observedAt: "2026-06-26",
  })!;
  const coors = { ...official, drinkLabel: regular };
  const light = { ...official, drinkLabel: "Coors Light" };
  for (const pair of [[coors, light], [light, coors]]) {
    const drinks = basePubMenu(official.venueId, pair);
    expect(drinks.map((item) => item.name)).toEqual(pair.map((row) => row.drinkLabel));
    const requested = { id: "coors", label: "Coors" };
    expect(localMenuPint(official.venueId, pair, requested)).toMatchObject({ name: regular, priceGbp: 6.8 });
    expect(localMenuPint(official.venueId, [light], requested)?.name).toBe("Coors Light");
    const dearerLight = { ...light, priceGbp: 7.8 };
    expect(localMenuPint(official.venueId, [dearerLight, coors], requested)?.priceGbp).toBe(6.8);
    expect(currentBaseListedPint([dearerLight, coors])?.priceGbp).toBe(6.8);
    expect(currentBaseListedPint([coors, { ...light, priceGbp: 6.2 }])?.priceGbp).toBe(6.2);
  }
  const marked = [{ ...coors, drinkLabel: `${regular} (Pint)` }, { ...light, drinkLabel: "Coors Light (Pint)", priceGbp: 6.2 }];
  for (const pair of [marked, [...marked].reverse()]) {
    const menu = basePubMenu(official.venueId, pair);
    expect(menuBasketItems(official.venueId, [], menu).map((d) => d.unitPence).sort()).toEqual([620, 680]);
    expect(currentBaseListedPint(pair)?.priceGbp).toBe(6.2);
  }
  const newerLight = { ...light, observedAt: "2026-12-30", priceGbp: 7.8 };
  const dearerPair = [marked[0]!, { ...marked[1]!, priceGbp: 7.8 }];
  for (const choices of [marked, dearerPair, [...marked, newerLight], [newerLight, ...marked]]) {
    expect(basePubMenu(official.venueId, choices)).toHaveLength(2);
    expect(localMenuPint(official.venueId, choices, { id: "coors", label: "Coors" }))
      .toMatchObject({ name: `${regular} (Pint)`, priceGbp: 6.8 });
  }
  const olderLight = { ...directory, drinkLabel: "Coors Light", servingSize: "568ml" };
  const oldId = basePubMenu(official.venueId, [olderLight])[0]!.id;
  for (const rows of [[olderLight, ...marked], [...marked, olderLight]]) {
    const menu = basePubMenu(official.venueId, rows);
    expect(menu).toHaveLength(2);
    expect(menu.filter((item) => item.previousRatings?.some((ref) => ref.id === oldId))
      .map((item) => item.name)).toEqual(["Coors Light (Pint)"]);
  }
  expect(basePubMenu(official.venueId, [light, { ...directory, drinkLabel: "Coors" }])).toHaveLength(1);
});

it("keeps the old Dublin pint scores separate after the menu replaces their printed names", async () => {
  const venueId = "venue-ie-r14462907";
  const { rows } = await iePriceBundleRowsFor(venueId);
  const menu = basePubMenu(venueId, rows);
  for (const [name, oldName, id] of [
    ["Rockshore Lager", "Rockshore", "drink-item-e2e1265cb6b7713c"],
    ["Neck Oil", "Beavertown Neck Oil", "drink-item-40a0d2f62277c6d6"],
    ["Moretti", "Birra Moretti", "drink-item-06ff4652ff7533b2"],
    ["Bulmers Cider", "Bulmers", "drink-item-fe77565073da8a30"],
    ["Orchard Thieves Cider", "Orchard Thieves", "drink-item-5aa84f4f2099d72f"],
  ] as const) {
    expect(menu.filter((item) => item.previousRatings?.some((r) => r.id === id && r.name === oldName))
      .map((item) => [item.name, item.servingSize])).toEqual([[name, "Pint"]]);
    expect(menu.some((item) => item.id === id)).toBe(false);
  }
});

it("combines plain Rockshore with its lager pint and retains the selected rating", () => {
  for (const [venueId, sourceUrl, drinkLabel, priceEur] of [
    ["venue-ie-n1809978651", "https://guysbarclifden.com/drinks-menu", "Rockshore Lager(Pint)", 6.8],
    ["venue-ie-w696901408", "https://brannigansbar.ie/menu/", "ROCKSHORE LAGER", 7.3],
  ] as const) {
    const drink = {
      venueId, host: new URL(sourceUrl).hostname, sourceUrl, drinkLabel, priceEur,
      servingSize: "pint", category: "beer", observedAt: "2026-12-25T14:49:09.096Z",
    };
    const newest = iePriceRow(drink)!;
    const original = venueId.startsWith("venue-ie-w")
      ? { sourceUrl: "https://www.getpint.ie/pub/brannigan-s", host: "www.getpint.ie", sourceType: "getpint", observedAt: "2026-02-16" }
      : { sourceType: "official_menu", observedAt: "2026-12-25" };
    const first = iePriceRow({ ...drink, ...original, drinkLabel: "Rockshore" })!;
    const selected = basePubMenu(venueId, [newest])[0]!;
    for (const pair of [[newest, first], [first, newest]]) {
      const menu = basePubMenu(venueId, pair);
      expect(menu.map((d) => [d.id, d.name])).toEqual([[selected.id, drinkLabel]]);
      const [loser] = basePubMenu(venueId, [first]);
      expect(menu[0]?.previousRatings).toEqual([{ id: loser!.id, name: "Rockshore" }]);
      expect(basePubMenu(venueId, [...pair, first])[0]?.previousRatings).toEqual(menu[0]?.previousRatings);
      expect(basePubMenu(venueId, [newest, newest])[0]?.previousRatings).toBeUndefined();
      const variants = [
        { drinkLabel: "Rockshore", servingSize: "half-pint" }, { drinkLabel: "Rockshore Cider" },
        { drinkLabel: "Rockshore Lager 0.0", category: "alcohol-free" }, { drinkLabel: "Rockshore Light" },
      ].map((row) => iePriceRow({ ...drink, ...row })!);
      expect(basePubMenu(venueId, [...pair, ...variants])).toHaveLength(5);
    }
  }
});

it("shows one Smithwick’s pint across operator spellings without changing the selected rating", () => {
  for (const [id, website, otherName, price] of [
    ["venue-ie-n1809978651", "https://guysbarclifden.com/drinks-menu", "Smithwicks(Pint)", 6.5],
    ["venue-ie-w696901408", "https://brannigansbar.ie/menu/", "SMITHWICKS", 6.8],
  ] as const) {
    const drink = {
      venueId: id, host: new URL(website).hostname, sourceUrl: website, drinkLabel: otherName, category: "beer",
      servingSize: "pint", priceEur: price, observedAt: "2026-12-25T14:49:09.096Z",
    };
    const source = iePriceRow(drink)!;
    const selected = basePubMenu(id, [source])[0]!;
    const other = id.startsWith("venue-ie-w")
      ? { sourceUrl: "https://www.getpint.ie/pub/brannigan-s", host: "www.getpint.ie", sourceType: "getpint", observedAt: "2026-02-16" }
      : { sourceType: "official_menu", observedAt: "2026-12-25" };
    for (const drinkLabel of ["Smithwick's", "Smithwick’s"]) {
      const older = iePriceRow({ ...drink, ...other, drinkLabel })!;
      expect(basePubMenu(id, [older])[0]!.id).not.toBe(selected.id);
      for (const pair of [[older, source], [source, older]]) {
        const menu = basePubMenu(id, pair);
        expect(menu.map((d) => [d.id, d.name])).toEqual([[selected.id, otherName]]);
        expect(menuBasketItems(id, [], menu).map((item) => item.unitPence)).toEqual([Math.round(price * 100)]);
      }
    }
    const vintage = iePriceRow({ ...drink, drinkLabel: "Smithwick’s Pale Ale" })!;
    const half = iePriceRow({ ...drink, drinkLabel: "Smithwick's", servingSize: "half-pint" })!;
    expect(basePubMenu(id, [source, vintage, half])).toHaveLength(3);
  }
});

it("compares equivalent printed Irish pints consistently and retains both source measures", () => {
  const pub = {
    venueId: "venue-ie-w237752111", host: "bridgest.ie", sourceUrl: "https://bridgest.ie/drinks.html",
    observedAt: "2026-12-25", category: "beer", drinkLabel: "Guinness",
  };
  const pint = { ...pub, priceEur: 7, servingSize: "Pint" };
  const ml = { ...pub, priceEur: 5, servingSize: "568 ml" };
  const short = { ...pub, priceEur: 5, servingSize: "1 pt" };
  const brand = { id: "guinness", label: "Guinness" };
  for (const pair of [[pint, ml], [ml, pint], [{ ...ml, priceEur: 8 }, pint]]) {
    const kept = irishPricesByVenue(pair).get(pub.venueId)!;
    expect(kept).toEqual(pair.map(iePriceRow));
    const winner = pair[0]!.priceEur === 8 ? pair[0]! : pint;
    const expected = { priceGbp: winner.priceEur, servingSize: winner.servingSize };
    expect(currentBaseListedPint(kept)).toMatchObject(expected);
    expect(localMenuPint(pub.venueId, kept, brand)).toMatchObject(expected);
  }
  expect(currentBaseListedPint(irishPricesByVenue([pint, short]).get(pub.venueId)!))
    .toMatchObject({ priceGbp: 7, servingSize: "Pint" });
  const inferred = { ...pint, originalServing: null, assumedPint: true, sizeBasis: "user-default-pint" };
  const volume = { ...ml, priceEur: 7 };
  for (const rows of [[pint, volume, inferred], [inferred, volume, pint], [volume, inferred, pint]]) {
    const kept = irishPricesByVenue(rows).get(pub.venueId)!;
    expect(kept).toHaveLength(2);
    expect(kept.map((row) => row.servingSize).sort()).toEqual(["568 ml", "Pint"]);
    expect(kept.every((row) => !row.assumedPint)).toBe(true);
    expect(currentBaseListedPint(kept)?.priceGbp).toBe(7);
    expect(localMenuPint(pub.venueId, kept, brand)?.priceGbp).toBe(7);
  }
});

it("compares Irish pint spellings with the menu tie rule without changing the winning serving", () => {
  const pub = {
    venueId: "venue-ie-w237752111", host: "bridgest.ie", sourceUrl: "https://bridgest.ie/drinks.html",
    observedAt: "2026-12-25", category: "beer", drinkLabel: "Guinness",
  };
  const brand = { id: "guinness", label: "Guinness" };
  for (const servingSize of ["1 pt", "pt", "568 ml", "568  ml", "568ml"]) {
    for (const priceEur of [5, 7]) {
      const printed = { ...pub, priceEur, servingSize };
      const assumed = { ...pub, priceEur: 6, servingSize: "Pint", assumedPint: true,
        originalServing: null, sizeBasis: "user-default-pint" };
      for (const pair of [[assumed, printed], [printed, assumed]]) {
        const rows = irishPricesByVenue(pair).get(pub.venueId)!;
        const selected = priceEur > 6 ? printed : assumed;
        for (const found of [currentBaseListedPint(rows), localMenuPint(pub.venueId, rows, brand)]) {
          expect(found?.priceGbp).toBe(selected.priceEur);
          expect(found?.servingSize).toBe(selected.servingSize);
          expect(!!found?.assumedPint).toBe(selected === assumed);
        }
      }
    }
  }
});

it("recognises only a printed pint as evidence against the same source's default", () => {
  const recorded = {
    venueId: "venue-ie-w237752111", host: "bridgest.ie", sourceUrl: "https://bridgest.ie/drinks.html",
    observedAt: "2026-12-25", category: "beer", drinkLabel: "Guinness", priceEur: 1.95, servingSize: "Pint",
  };
  const assumed = { ...recorded, originalServing: null, assumedPint: true, sizeBasis: "user-default-pint" };
  const legacy = { ...recorded, originalServing: null };
  for (const entries of [[legacy, assumed], [assumed, legacy]]) {
    const rows = irishPricesByVenue(entries).get(recorded.venueId)!;
    expect(currentBaseListedPint(rows)).toBeNull();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.assumedPint).toBe(true);
  }
});

it.each(["568  ml", "1 pt", "pt", "568ml"])("retains a printed Irish %s and avoids quoting it twice", (servingSize) => {
  const quote = {
    venueId: "venue-ie-w237752111", host: "bridgest.ie", sourceUrl: "https://bridgest.ie/drinks.html",
    observedAt: "2026-12-25", category: "beer", drinkLabel: "Guinness", priceEur: 5.7,
  };
  const rows = irishPricesByVenue([
    { ...quote, servingSize: "Pint", originalServing: null, assumedPint: true, sizeBasis: "user-default-pint" },
    { ...quote, servingSize, originalServing: servingSize, sizeBasis: "printed" },
  ]).get(quote.venueId)!;
  const report = { name: quote.drinkLabel, price: quote.priceEur, receipt: { observedOn: "2026-11-01", publisher: null } };
  expect(pintsOutsideMenu(rows, [report])).toEqual([]);
  expect(currentBaseListedPint(rows)?.servingSize).toBe(servingSize);
  expect(localMenuPint(quote.venueId, rows, { id: "guinness", label: "Guinness" })?.servingSize).toBe(servingSize);
});

it("compares Irish pints without treating a bottle or an unstated measure as a pint", () => {
  const beer = {
    venueId: "venue-ie-w237752111", category: "beer", drinkLabel: "Heineken",
    host: "bridgest.ie", sourceUrl: "https://bridgest.ie/drinks.html", observedAt: "2026-12-25",
  };
  const smaller = [undefined, "unknown", "bottle"].map((servingSize) =>
    iePriceRow({ ...beer, servingSize, priceEur: 5.3 })!,
  );
  expect(currentBaseListedPint(smaller)).toBeNull();
  const pint = iePriceRow({ ...beer, servingSize: "pint", priceEur: 5.9 })!;
  expect(currentBaseListedPint([...smaller, pint])?.priceGbp).toBe(5.9);
  const inferred = { ...beer, servingSize: "Pint", priceEur: 5.7,
    assumedPint: true, originalServing: null, sizeBasis: "user-default-pint" };
  const assumed = iePriceRow(inferred)!;
  expect(currentBaseListedPint([assumed])).toMatchObject({ priceGbp: 5.7, assumedPint: true });
  const withoutHost = iePriceRow({ ...inferred, host: undefined })!;
  expect(currentBaseListedPint([withoutHost])?.assumedPint).toBe(true);
  const printed = { ...beer, servingSize: "Pint", priceEur: 5.7 };
  const measured = iePriceRow(printed)!;
  const noPublisher = { ...printed, host: undefined };
  for (const pair of [[inferred, printed], [printed, inferred], [inferred, noPublisher], [noPublisher, inferred]]) {
    expect(irishPricesByVenue(pair).get(beer.venueId)).toEqual([measured]);
  }
  const guinness = { id: "guinness", label: "Guinness" };
  const unmeasured = { ...inferred, drinkLabel: guinness.label };
  for (const drinkLabel of ["GUINNESS", "guinness"]) {
    const copy = { ...noPublisher, drinkLabel };
    for (const pair of [[unmeasured, copy], [copy, unmeasured]]) {
      const resolved = irishPricesByVenue(pair).get(beer.venueId)!;
      expect(resolved).toHaveLength(1);
      expect(venueDisplayMenuUpdates(resolved)).toHaveLength(1);
      expect(localMenuPint(beer.venueId, resolved, guinness)?.priceGbp).toBe(5.7);
      expect(resolved[0]?.assumedPint).toBeUndefined();
    }
  }
  for (const distinct of [
    { drinkLabel: "Heineken 0.0" }, { servingSize: "Pint bottle" }, { sourceUrl: "https://bridgest.ie/bar" },
    { observedAt: "2026-12-24" }, { priceEur: 6.7 },
  ]) {
    const resolved = irishPricesByVenue([inferred, { ...printed, ...distinct }]).get(beer.venueId)!;
    expect(resolved).toHaveLength(2);
    expect(resolved[0]?.assumedPint).toBe(true);
  }
  const volume = { ...printed, servingSize: "568  ml" };
  expect(irishPricesByVenue([inferred, volume]).get(beer.venueId)).toMatchObject([{ servingSize: "568  ml" }]);
  const credited = venueDisplayMenuUpdates([measured])[0]!;
  for (const assumedPint of ["false", "true", 1, false, null]) {
    expect(isValidDrinkPriceUpdate({ ...credited, assumedPint })).toBe(false);
  }
  expect(isValidDrinkPriceUpdate({ ...credited, assumedPint: true })).toBe(true);
  expect(isValidDrinkPriceUpdate({ ...credited, servingSize: "Half", itemId: undefined, assumedPint: true })).toBe(false);
  const position = { sourcePage: 1, sourceSection: "Bar", sourceOutlet: "Main" };
  const first = { ...inferred, ...position };
  for (const distinct of [{ sourcePage: 2 }, { sourceSection: "Restaurant" }, { sourceOutlet: "Side" }]) {
    const readings = irishPricesByVenue([first, { ...printed, ...position, ...distinct }]).get(beer.venueId)!;
    expect(readings).toEqual([assumed, measured]);
  }
  expect(irishPricesByVenue([first, { ...printed, ...position }]).get(beer.venueId)).toEqual([measured]);
  const previous = { ...measured, drinkLabel: "Guinness", observedAt: "2026-12-24", priceGbp: 6 };
  for (const newer of [withoutHost, { ...assumed, priceGbp: 1.95 }]) {
    expect(localMenuPint(beer.venueId, [previous, { ...newer, drinkLabel: "Guinness" }], guinness)?.priceGbp).toBe(6);
  }
  for (const drinkLabel of ["Guinness ", "guinness"]) {
    expect(localMenuPint(beer.venueId, [previous, { ...measured, drinkLabel }], guinness)?.priceGbp).toBe(6);
  }
  expect(localMenuPint(beer.venueId, [previous, { ...measured, drinkLabel: "Guinness" }], guinness)?.priceGbp).toBe(5.7);
  const ratingId = (row: UkPriceBundleRow) => drinkFromPriceUpdate(venueDisplayMenuUpdates([row])[0]!).id;
  expect(ratingId(assumed)).toBe(ratingId(measured));
  for (const servingSize of ["568 ml", "568  ml", "pt", "1 pt"]) {
    const uncredited = { ...noPublisher, servingSize };
    for (const pair of [[inferred, uncredited], [uncredited, inferred]]) {
      const resolved = irishPricesByVenue(pair).get(beer.venueId)!;
      const [update] = venueDisplayMenuUpdates(resolved);
      const drink = drinkFromPriceUpdate(update!);
      expect(drink.id).toBe(ratingId(assumed));
      expect(drink.servingSize).toBe(servingSize);
      expect(drink.provenance.assumedPint).toBeUndefined();
      expect(isValidDrinkPriceUpdate({ ...update, pintRatingSize: "Pint bottle" })).toBe(false);
      expect(isValidDrinkPriceUpdate({ ...update, pintRatingSize: "Half" })).toBe(false);
      expect(isValidDrinkPriceUpdate({ ...update, venueKey: "venue-uk-w1" })).toBe(false);
      expect(isValidDrinkPriceUpdate({ ...update, assumedPint: true })).toBe(false);
    }
    const stated = { ...printed, servingSize };
    for (const pair of [[inferred, stated], [stated, inferred]]) {
      const resolved = irishPricesByVenue(pair).get(beer.venueId)!;
      const [update] = venueDisplayMenuUpdates(resolved);
      const drink = drinkFromPriceUpdate(update!);
      expect(drink.id).toBe(ratingId(iePriceRow(pair[0])!));
      expect(menuBasketItems(beer.venueId, [], [drink])[0]?.serving).toBe(servingSize);
      expect(menuServingLabel("beer", servingSize, beer.drinkLabel, beer.host, "menu", false, beer.venueId))
        .toBe(servingSize);
    }
  }
  for (const changed of [{ ...measured, priceGbp: 12.01 }, { ...assumed, priceGbp: 12.01 }]) {
    const current = { ...changed, drinkLabel: guinness.label };
    expect(localMenuPint(beer.venueId, [previous, current], guinness)?.priceGbp).toBe(6);
    expect(localMenuPint(beer.venueId, [current], guinness)).toBeNull();
  }
  const low = { ...measured, priceGbp: 1.95, drinkLabel: guinness.label };
  expect(localMenuPint(beer.venueId, [previous, low], guinness)?.priceGbp).toBe(1.95);
  expect(isBeerPintBundleRow(assumed)).toBe(true);
  expect(currentBaseListedPint([{ ...assumed, priceGbp: 1.95 }])).toBeNull();
  expect(currentBaseListedPint([{ ...measured, priceGbp: 1.95 }])?.priceGbp).toBe(1.95);
  const menu = (row: UkPriceBundleRow) =>
    venueDisplayMenuUpdates([{ ...row, priceGbp: 1.95 }]).map((update) => drinkFromPriceUpdate(update));
  expect(menu(assumed)).toHaveLength(1);
  expect(beerMenuPints(menu(assumed))).toEqual([]);
  expect(beerMenuPints(menu(measured))).toHaveLength(1);
  expect(menuServingLabel("beer", assumed.servingSize!, assumed.drinkLabel, assumed.publisher, "menu", assumed.assumedPint))
    .toBe("Pint (assumed)");
  const drinks = venueDisplayMenuUpdates([assumed, pint]).map((update) => drinkFromPriceUpdate(update));
  expect(menuBasketItems(beer.venueId, [], drinks).map((item) => item.serving)).toEqual(["Pint, assumed", "pint"]);
  expect(iePriceRow({ ...inferred, servingSize: "half pint" })?.servingSize).toBe("half pint");
  const cider = iePriceRow({ ...inferred, category: "other", drinkLabel: "Rockshore Cider" })!;
  expect(cider).toMatchObject({ servingSize: "Pint", assumedPint: true });
  expect(currentBaseListedPint([cider, ...smaller])).toBeNull();
});

it("rejects unmarked cheap amounts in a shard and displays a marked full pint", () => {
  const day = "2024-12-16";
  const pubs = [["w42226803", "The Royal", "Runcorn", 53.342, -2.735, ""]];
  const ref = "w42226803";
  for (const value of [[195, day], [0, day, "pint"], [195, day, "half"], [1299, day, "pint"]]) {
    const listedPints = { [ref]: value };
    expect(ukBaseListedPintsMatchShard(listedPints, pubs)).toBe(false);
    expect(parseUkBaseShard({ pubs, listedPints })[0]?.listedPint).toBeUndefined();
  }
  const listedPints = { [ref]: [195, day, "pint"] };
  expect(ukBaseListedPintsMatchShard(listedPints, pubs)).toBe(true);
  const parsed = parseUkBaseShard({ pubs, listedPints });
  const restored = parseUkBaseRestoreResponse({ pub: parsed[0] }, "venue-uk-w42226803");
  expect(restored?.listedPint).toEqual([195, day, "pint"]);
  expect(parsed[0]?.listedPint).toEqual(restored?.listedPint);
  expect(ukBasePubsToGeoJSON(parsed).features[0]?.properties).toMatchObject({ listedPriceLabel: "£1.95" });
});

it("reads a named full pint from a pint-only website but skips half pints and time-limited prices", () => {
  const price = { price: "£1.99", age: "5 months ago", happyHour: false, label: "Bud Light" };
  expect(readCheapestPintPub([
    price, { ...price, happyHour: true }, { ...price, label: "Monday lager" },
    { ...price, label: "Half pint" }, { ...price, label: "Bud Light bottle" },
    { ...price, label: "Bud Light happy hour" }, { ...price, label: "Bud Light 0.0%" },
    { ...price, label: "Bud Light (with the app)" },
  ], "2026-12-18T13:24:40.084Z")).toEqual([
    { category: "beer", drinkLabel: "Bud Light", priceGbp: 1.99, servingSize: "Pint", observedAt: "2026-06-15" },
  ]);
});
