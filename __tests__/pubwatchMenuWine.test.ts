import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { applyDrinkPriceUpdatesToMenu } from "@/lib/drinkPriceUpdates";
import { namedBundleMenuUpdates, venueDisplayMenuUpdates } from "@/lib/venuePriceUpdates";
import { readHarvestOverlayPrices } from "@/lib/harvestOverlayPrices.server";
import { isPubWatchMenuWine } from "@/lib/harvest/pubwatch";
import { selectListedPourObservations } from "@/lib/landingNonBeerEligibility";
import { authoritativeBundleRows, bundlePricesForCategory, parseUkPriceBundleRows, strongestBundleRow } from "@/lib/ukPriceBundle";
import { ukPriceBundleRowsByVenue } from "@/lib/ukPriceBundle.server";
import { venueListedDrinkRows } from "@/lib/venueListedDrinks";
import { curatedVenuePriceUpdatesFor } from "@/lib/curatedVenuePriceUpdates.server";

it.each([
  ["venue-1embrnu", "Cintila White", "Zibibbo 'Vitese'", "175ml", 7.2],
  ["venue-uk-w501752233", "Merlot, Organic, Vina La Puya", "Shiraz, Pitchfork", "175ml", 7.4],
  ["venue-uk-w350336654", "Wild Garden Chenin Blanc", "Pinot Grigio", "125ml", 8],
] as const)("retains both names when one PubWatch row quotes two wines at %s", async (id, first, second, servingSize, priceGbp) => {
  const { byVenue } = await ukPriceBundleRowsByVenue();
  const matching = byVenue.get(id)?.filter((row) =>
    row.category === "wine" && row.publisher === "PubWatch UK" &&
    row.servingSize === servingSize && row.priceGbp === priceGbp &&
    (row.drinkLabel === first || row.drinkLabel === second),
  );
  expect(matching?.map((row) => row.drinkLabel).sort()).toEqual([first, second].sort());
});

it("uses the cheapest glass when the same PubWatch reading lists another wine", async () => {
  const { byVenue } = await ukPriceBundleRowsByVenue();
  const wines = byVenue.get("venue-1embrnu")!.filter((row) => row.category === "wine");
  const listed = selectListedPourObservations(wines, new Map([["venue-1embrnu", { borough: "Brent" }]]), () => true);
  expect(listed.wine["venue-1embrnu"]).toMatchObject({
    drink: "Braucol Syrah", servingSize: "175ml", pricePence: 650, observedAt: "2026-12-15",
  });
  for (const id of ["venue-1embrnu", "venue-uk-w501752233", "venue-uk-w350336654"]) {
    const glasses = byVenue.get(id)!.filter((row) => row.category === "wine" && row.publisher === "PubWatch UK");
    expect(glasses).toHaveLength(3);
    expect(glasses.map((row) => row.observedAt)).toEqual(Array(3).fill("2026-12-15"));
  }
});

it("shows a named bottle on its UK pub menu without creating a listed pint", async () => {
  const result = await readHarvestOverlayPrices("venue-uk-w38616056");
  expect(result.listedPrice).toBeUndefined();
  expect(result.drinkMenu).toContainEqual(expect.objectContaining({
    name: "I Heart Sauvignon Blanc", category: "wine", servingSize: "bottle", priceGbp: 7.99,
  }));
});

it("keeps an unstated pour off glass comparisons and preserves its printed price", async () => {
  const { drinkMenu = [] } = await readHarvestOverlayPrices("venue-uk-w409891416");
  const wine = drinkMenu.find((drink) => drink.name === "Macabeo, Borsao 2023");
  expect(wine?.priceGbp).toBe(4.5);
  expect(wine?.servingSize).toBeUndefined();
  expect(wine?.provenance.source).toBe("PubWatch UK");
  expect(venueListedDrinkRows(drinkMenu)).toEqual([]);
  const updates = await curatedVenuePriceUpdatesFor({ id: "venue-4k7ida", prices: [] });
  const curated = updates?.drink.find((drink) => drink.drinkName === "Giotti Pinot Grigio");
  expect(curated?.priceGbp).toBe(5.6);
  expect(curated?.servingSize).toBeUndefined();
});

it("does not replace a pub's estimate or compete for the cheapest wine", async () => {
  const { byVenue } = await ukPriceBundleRowsByVenue();
  const rows = byVenue.get("venue-uk-w38616056")!.filter((row) => row.menuOnly);
  expect(rows.length).toBeGreaterThan(0);
  expect(authoritativeBundleRows(rows)).toEqual([]);
  expect(namedBundleMenuUpdates(rows)).toEqual([]);
  expect(strongestBundleRow(rows).standing).not.toBe("listed");
  expect(bundlePricesForCategory(rows, "wine").listed).toBeNull();
  expect(parseUkPriceBundleRows([{ ...rows[0], menuOnly: "yes" }])).toEqual([]);
  expect(parseUkPriceBundleRows([{ ...rows[0], servingSize: "18.75ml" }])).toEqual([]);
});

it("requires a real date, an in-band figure and the exact reviewed serving", () => {
  const readAt = "2026-12-18T13:30:35.382Z";
  const wine = {
    category: "wine", drinkLabel: "Verdejo", drinkSubtype: "wine-white", priceGbp: 8,
    observedAt: "2026-12-15", printedMeasure: "12.5cl", servingSize: "125ml",
  } as const;
  expect(isPubWatchMenuWine(wine, readAt)).toBe(true);
  for (const change of [
    { printedMeasure: "unknown" }, { servingSize: "175ml" }, { printedMeasure: "18.75ml", servingSize: "18.75ml" },
    { priceGbp: 2.99 }, { priceGbp: 18.01 }, { observedAt: "2026-12-19" }, { observedAt: "2026-02-30" },
    { drinkLabel: "unknown" },
  ]) expect(isPubWatchMenuWine({ ...wine, ...change }, readAt)).toBe(false);
});

it("keeps a printed house wine description without inventing a grape or a glass", async () => {
  const venueId = "venue-uk-w533670749";
  // The survey retired The Lighthouse. Its original observations remain a
  // real rendering fixture, but must no longer reach the public reader.
  const archive = JSON.parse(readFileSync("data/uk_prices/pubwatch_menu_wines.json", "utf8")) as {
    source: string;
    rows: { venueId: string; sourceUrl: string; priceGbp: number; drinkLabel: string }[];
  };
  const records = archive.rows.filter((row) => row.venueId === venueId);
  expect(records).toHaveLength(2);
  const rows = parseUkPriceBundleRows(records.map((row) => ({
    ...row, lane: "listing-site", standing: "listed", publisher: archive.source, menuOnly: true,
  })));
  const updates = venueDisplayMenuUpdates(rows);
  const drinkMenu = applyDrinkPriceUpdatesToMenu(venueId, [], updates, updates.map((update) => update.venueKey));
  for (const colour of ["white", "red"]) {
    const description = `House ${colour} (variety not listed)`;
    const drink = drinkMenu.find((row) => row.name === description);
    expect(drink?.priceGbp).toBe(6);
    expect(drink?.servingSize).toBeUndefined();
  }
  expect(venueListedDrinkRows(drinkMenu)).toEqual([]);
  expect((await readHarvestOverlayPrices(venueId)).drinkMenu).toBeUndefined();
});

it("accepts a printed description only for the same drink and colour", () => {
  const readAt = "2026-12-18T13:30:35.382Z";
  const wine = {
    category: "wine", drinkLabel: "House white (variety not listed)", drinkSubtype: "wine-white",
    priceGbp: 6, observedAt: "2026-12-15", printedMeasure: "unknown",
    printedName: "unknown (house white, variety not listed)",
  } as const;
  expect(isPubWatchMenuWine(wine, readAt)).toBe(true);
  for (const change of [
    { drinkLabel: "Chardonnay" }, { drinkSubtype: "wine-red" }, { printedName: "unknown" },
    { printedName: "unknown (variety not listed)" }, { printedName: "Pinot Grigio" },
    { printedName: undefined }, { printedName: undefined, drinkSubtype: "wine-red" },
    { printedName: undefined, drinkLabel: "Merlot (variety not listed)" },
    { printedName: "House white (variety not listed)" },
    { printedName: "TBC" }, { printedName: undefined, drinkLabel: "unknown (wine)" },
  ] as const) expect(isPubWatchMenuWine({ ...wine, ...change }, readAt)).toBe(false);
});

it("keeps glass descriptors off comparisons and prevents a menu restriction on ordinary glass volumes", async () => {
  const { drinkMenu = [] } = await readHarvestOverlayPrices("venue-uk-n33433070");
  const glass = drinkMenu.find((drink) => drink.name === "Meursault, Mat Rot, Burgundy");
  expect(glass?.servingSize).toBe("glass");
  for (const servingSize of ["50ml", "70ml", "100ml", "187ml", "bottle", "glass", "small", "medium", "regular", "M", "S", "Sml", "sml"]) {
    expect(venueListedDrinkRows([{ ...glass!, servingSize }]), servingSize).toEqual([]);
  }
  const { byVenue } = await ukPriceBundleRowsByVenue();
  const row = byVenue.get("venue-uk-n33433070")!.find((r) => r.menuOnly && r.drinkLabel === glass?.name);
  expect(row?.servingSize).toBe("glass");
  for (const servingSize of ["125ml", "150ml", "175ml", "250ml"]) {
    expect(parseUkPriceBundleRows([{ ...row, servingSize }])).toEqual([]);
  }
});

it("keeps the printed case of a reviewed wine beside the correct serving", async () => {
  const result = await readHarvestOverlayPrices("venue-uk-n10873747539");
  expect(result.drinkMenu).toContainEqual(expect.objectContaining({
    name: "house white", category: "wine", servingSize: "175ml", priceGbp: 5,
  }));
  const { byVenue } = await ukPriceBundleRowsByVenue();
  const row = byVenue.get("venue-uk-n10873747539")!.find(r => r.drinkLabel === "house white")!;
  expect(namedBundleMenuUpdates([row])).toHaveLength(1);
  for (const invalid of [
    { sourceUrl: "https://pubwatchuk.co.uk.example.org/venue/the-pub" },
    { sourceUrl: "https://pubwatchuk.co.uk/" },
    { publisher: "Other" }, { lane: "site-harvest" as const },
    { category: "other" }, { drinkLabel: "burger and chips" },
  ]) expect(namedBundleMenuUpdates([{ ...row, ...invalid }])).toEqual([]);
});

it("keeps The Bull’s £8 Verdejo alongside its second price and out of glass comparisons", async () => {
  const { drinkMenu = [] } = await readHarvestOverlayPrices("venue-uk-n11658441");
  const wines = drinkMenu.filter((drink) => /Verdejo|Monastrell/.test(drink.name));
  expect(wines).toHaveLength(4);
  for (const name of ["Verdejo", "Monastrell"]) {
    const pair = wines.filter((wine) => wine.name.includes(name));
    expect(pair.every((wine) => wine.provenance.menuOnly && wine.provenance.source === "thebullcharlbury.com")).toBe(true);
    expect(pair.map((wine) => [wine.provenance.priceColumn, wine.priceGbp])).toEqual([[1, 8], [2, 36]]);
  }
  expect(venueListedDrinkRows(wines)).toEqual([]);
});
