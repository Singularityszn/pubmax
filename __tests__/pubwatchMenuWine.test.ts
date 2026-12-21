import { expect, it } from "vitest";
import { namedBundleMenuUpdates } from "@/lib/venuePriceUpdates";
import { readHarvestOverlayPrices } from "@/lib/harvestOverlayPrices.server";
import { isPubWatchMenuWine } from "@/lib/harvest/pubwatch";
import { authoritativeBundleRows, bundlePricesForCategory, parseUkPriceBundleRows, strongestBundleRow } from "@/lib/ukPriceBundle";
import { ukPriceBundleRowsByVenue } from "@/lib/ukPriceBundle.server";
import { venueListedDrinkRows } from "@/lib/venueListedDrinks";
import { curatedVenuePriceUpdatesFor } from "@/lib/curatedVenuePriceUpdates.server";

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

it("keeps a named 175ml glass eligible in the menu and the bundle", async () => {
  const id = "venue-uk-n12183990594";
  const { drinkMenu = [] } = await readHarvestOverlayPrices(id);
  expect(venueListedDrinkRows(drinkMenu)).toContainEqual(expect.objectContaining({
    id: "wine", unit: "175ml glass", priceGbp: 8,
  }));
  const { byVenue } = await ukPriceBundleRowsByVenue();
  const rows = byVenue.get(id)!.filter((row) => row.drinkLabel === "Borgia Macabeo");
  expect(authoritativeBundleRows(rows)).toHaveLength(1);
  expect(bundlePricesForCategory(rows, "wine").listed).toMatchObject({ servingSize: "175ml", priceGbp: 8 });
});

it("keeps a printed house wine description without inventing a grape or a glass", async () => {
  const { drinkMenu = [] } = await readHarvestOverlayPrices("venue-uk-w533670749");
  for (const colour of ["white", "red"]) {
    const description = `House ${colour} (variety not listed)`;
    const drink = drinkMenu.find((row) => row.name === description);
    expect(drink?.priceGbp).toBe(6);
    expect(drink?.servingSize).toBeUndefined();
  }
  expect(venueListedDrinkRows(drinkMenu)).toEqual([]);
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

it("preserves the printed wine name and colour when removing paired quotes for display", async () => {
  const wine = {
    category: "wine", drinkLabel: "Petit Paul Blanc, Pays d'Oc", drinkSubtype: "wine-white",
    printedName: "'petit paul' blanc, Pays d'Oc", printedMeasure: "125ml", servingSize: "125ml",
    observedAt: "2026-12-15", priceGbp: 5.15,
  } as const;
  const readAt = "2026-12-19T10:49:14.404Z";
  expect(isPubWatchMenuWine(wine, readAt)).toBe(true);
  expect(isPubWatchMenuWine({ ...wine, drinkSubtype: "wine-red" }, readAt)).toBe(false);
  expect(isPubWatchMenuWine({ ...wine, drinkLabel: "Another Blanc, Pays d'Oc" }, readAt)).toBe(false);
  const { drinkMenu = [] } = await readHarvestOverlayPrices("venue-uk-w1299221148");
  for (const colour of ["Blanc", "Rouge"]) {
    expect(drinkMenu).toContainEqual(expect.objectContaining({
      name: `Petit Paul ${colour}, Pays d'Oc`, servingSize: "125ml", priceGbp: 5.15,
    }));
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

it("does not infer a glass or enable a comparison for an unmeasured lowercase wine", async () => {
  const { drinkMenu = [] } = await readHarvestOverlayPrices("venue-uk-n1581329423");
  const wine = drinkMenu.find(drink => drink.name === "le wine merlot");
  expect(wine).toMatchObject({ category: "wine", priceGbp: 6, provenance: { menuOnly: true } });
  expect(wine?.servingSize).toBeUndefined();
  expect(venueListedDrinkRows(drinkMenu).some(row => row.id === "wine")).toBe(false);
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

it("shows each £4.70 Cadi Pointi once after the full Nailsea menu supersedes the short listings", async () => {
  const { drinkMenu = [] } = await readHarvestOverlayPrices("venue-uk-w636377793");
  const wines = drinkMenu.filter((drink) => drink.name.startsWith("Cadi Pointi"));
  expect(wines).toHaveLength(6);
  expect(wines.filter((wine) => wine.priceGbp === 4.7)).toHaveLength(2);
  expect(venueListedDrinkRows(wines)).toEqual([]);
});
