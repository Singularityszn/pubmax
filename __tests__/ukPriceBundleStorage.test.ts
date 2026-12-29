import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { authoritativeBundleRows, parseUkPriceBundleRows } from "@/lib/ukPriceBundle";
import { expandUkPriceBundleRows, packUkPriceBundleRows } from "@/lib/ukPriceBundleStorage";

const listed = {
  venueId: "venue-uk-w100", name: "The Bell", category: "beer", priceGbp: 1.79,
  lane: "site-harvest", standing: "listed", sourceUrl: "https://example.org/bell/menu",
  publisher: "The Bell", observedAt: "2026-12-01", drinkLabel: "Café Ale", servingSize: "Pint",
};
const estimate = {
  venueId: "venue-uk-w101", name: null, category: "beer", priceGbp: 5.2, lane: "estimate",
  standing: "estimate", sourceUrl: null, publisher: null, observedAt: "2026-12-01",
  basis: "Local median", sampleSize: 8,
};

describe("UK price storage", () => {
  it("round-trips key order, repeated rows, nulls, optional fields and exact primitive types", () => {
    const rows = [
      listed, { ...listed, priceGbp: 0, drinkLabel: "0", servingSize: undefined, menuOnly: true },
      estimate, { ...listed, sampleSize: null, basis: null, priceColumn: 1 }, listed,
    ];
    const packed = packUkPriceBundleRows(rows);
    expect(packed.version).toBe(2);
    expect(packed.values.venueId).toEqual(["venue-uk-w100", "venue-uk-w101"]);
    expect(packed.values.sourceUrl).toEqual([listed.sourceUrl, null]);
    const copy = JSON.parse(JSON.stringify(packed));
    expect(JSON.stringify(expandUkPriceBundleRows(copy))).toBe(JSON.stringify(rows));
    expect(packUkPriceBundleRows(JSON.parse(JSON.stringify(rows)))).toEqual(copy);
    expect(expandUkPriceBundleRows(packUkPriceBundleRows([]))).toEqual([]);
  });

  it("uses the same field values for validation and display in the previous array format", () => {
    let reads = 0;
    const legacy = {
      ...listed,
      get observedAt() { return ++reads === 1 ? listed.observedAt : "2099-01-01"; },
    };
    const parsed = parseUkPriceBundleRows([legacy, listed]);
    expect(parsed).toMatchObject([listed, listed]);
    expect(reads).toBe(1);
  });

  it("reads the previous array and applies identical row checks and price authority to both formats", () => {
    const rows = [listed, estimate, { ...listed, priceGbp: "1.79" }];
    const original = parseUkPriceBundleRows(rows);
    expect(original).toHaveLength(2);
    expect(expandUkPriceBundleRows(rows)).toBe(rows);
    const parsed = parseUkPriceBundleRows(packUkPriceBundleRows(rows));
    expect(parsed).toStrictEqual(original);
    expect(authoritativeBundleRows(parsed)).toEqual([expect.objectContaining(listed)]);
    expect(parseUkPriceBundleRows({})).toEqual([]);
  });

  it("preserves priced menu units without turning a flight, pot or bottle into a standard pour", () => {
    const servings = [
      ["coffee", "Espresso", "Small", 3.1],
      ["coffee", "Cappuccino", "Regular", 4.5],
      ["coffee", "Cappuccino", "Large", 5],
      ["coffee", "Cafetière", "For 1", 3.7],
      ["coffee", "Cafetière", "For 2", 5.7],
      ["wine", "Prosecco", "Single serve bottle", 6.5],
      ["alcohol-free", "Seedlip Spice + Ginger Ale", "Goblet", 10],
      ["whisky", "Jameson Whiskey Flight", "Flight of 3", 15],
    ] as const;
    const menu = servings.map(([category, drinkLabel, servingSize, priceGbp]) => ({
      ...listed, category, drinkLabel, servingSize, priceGbp, menuOnly: true,
    }));
    const wrongCategory = menu.map((row) => ({ ...row, category: "beer" }));
    const parsed = parseUkPriceBundleRows(packUkPriceBundleRows([...menu, ...wrongCategory, listed]));

    expect(parsed).toMatchObject([...menu, listed]);
    expect(authoritativeBundleRows(parsed)).toMatchObject([listed]);
  });

  it("keeps pitcher totals and the printed wine and spirit measures out of pint comparisons", () => {
    const servings = [
      ["beer", "Guinness", "4 pint pitcher", 24.8],
      ["other", "Inch’s Cider", "4 pint pitcher", 13.6],
      ["alcohol-free", "Heineken 0.0", "4 pint pitcher", 18],
      ["wine", "Prosecco", "Single serve", 7.2],
      ["wine", "Rose Wine", "187ml", 5.5],
      ["wine", "Coliman", "375ml carafe", 24.6],
      ["wine", "Pinot Gris", "375ml bottle", 39],
      ["wine", "Sauternes", "37.5cl bottle", 52],
      ["wine", "Tokaji", "50cl bottle", 62],
      ["wine", "Colheita", "75cl bottle", 172],
      ["wine", "Taittinger Brut Reserve", "1.5L bottle", 196],
      ["gin", "Gin Mare", "50ml", 13],
      ["rum", "Havana", "50ml", 12],
      ["whisky", "Talisker", "50ml", 12],
      ["vodka", "Grey Goose", "50ml", 16],
    ] as const;
    const menu = servings.map(([category, drinkLabel, servingSize, priceGbp]) => ({
      ...listed, category, drinkLabel, servingSize, priceGbp, menuOnly: true,
    }));
    const invalid = menu.map((row) => ({ ...row, category: "coffee" }));
    const valid = parseUkPriceBundleRows(packUkPriceBundleRows([...menu, ...invalid, listed]));

    expect(valid).toMatchObject([...menu, listed]);
    expect(authoritativeBundleRows(valid)).toMatchObject([listed]);
  });

  it("accepts the Assheton Arms 200ml wines only with their printed names and venue", () => {
    const wine = {
      ...listed, category: "wine", drinkLabel: "IL CORTIGIANO PROSECCO", priceGbp: 10.5, menuOnly: true,
      venueId: "venue-uk-w325726412", publisher: "jamesplaces.com", servingSize: "200ml",
      sourceUrl: "https://www.jamesplaces.com/assheton-arms/wp-content/uploads/sites/11/2026/12/07364-Assheton-Arms-Drinks-Menu-Update-July26-WEB.pdf",
    };
    const menu = [
      wine,
      { ...wine, drinkLabel: "LUNETTA PROSECCO ROSÉ EXTRA DRY, ITALY", priceGbp: 11 },
      { ...wine, drinkLabel: "LAURENT-PERRIER LA CUVÉE CHAMPAGNE, FRANCE", priceGbp: 14.5 },
    ];
    const parsed = parseUkPriceBundleRows(packUkPriceBundleRows([
      ...menu, { ...wine, drinkLabel: "House red" }, { ...wine, venueId: listed.venueId },
      { ...wine, sourceUrl: listed.sourceUrl, publisher: listed.publisher },
      { ...wine, publisher: "other.test" }, { ...wine, menuOnly: undefined },
    ]));

    expect(parsed).toMatchObject(menu);
    expect(authoritativeBundleRows(parsed)).toEqual([]);
  });

  it("keeps Alfie's 750ml wines and the King's Head wine codes out of measured comparisons", () => {
    const alfies = {
      ...listed, venueId: "venue-uk-w310741308", name: "Alfie's", publisher: "alfieswinchester.com",
      sourceUrl: "https://www.alfieswinchester.com/wp-content/uploads/sites/145/2026/01/2026-WINTER-WINE-MENU-1.pdf",
      category: "wine", drinkLabel: "VALDEMOREDA VIURA", servingSize: "750ml", priceGbp: 23, menuOnly: true,
    };
    const wine = {
      ...listed, venueId: "venue-1iz0h7y", name: "The Kings Head", publisher: "thekingsheadn21.co.uk",
      sourceUrl: "https://www.thekingsheadn21.co.uk/food-drink/", category: "wine",
      drinkLabel: "Te Henga Rose", servingSize: "M", priceGbp: 9.6, menuOnly: true,
    };
    const menu = [
      alfies, wine, { ...wine, servingSize: "B", priceGbp: 38.5 },
      { ...wine, drinkLabel: "Nyetimber Classic Cuvee", servingSize: "MG", priceGbp: 138.5 },
      { ...wine, drinkLabel: "Bodega Norton Finca La Colonia Coleccion Malbec", servingSize: "Mg", priceGbp: 78.5 },
      { ...wine, category: "alcohol-free", drinkLabel: "Steinbock, Riesling", servingSize: "B", priceGbp: 36 },
    ];
    const invalid = menu.flatMap((row) => [
      { ...row, venueId: listed.venueId },
      { ...row, publisher: "other.test" },
      { ...row, sourceUrl: listed.sourceUrl, publisher: listed.publisher },
      { ...row, menuOnly: undefined },
      // 750ml is already a valid beer package on other lists. Test a category without that measure.
      { ...row, category: "cocktail" },
    ]);
    const parsed = parseUkPriceBundleRows(packUkPriceBundleRows([
      ...menu, ...invalid, { ...wine, category: "beer" }, { ...alfies, drinkLabel: "Another drink" },
      { ...wine, servingSize: "XL" }, { ...wine, category: "alcohol-free", servingSize: "MG" },
    ]));
    expect(parsed).toMatchObject(menu);
    expect(authoritativeBundleRows(parsed)).toEqual([]);
    const glass = { ...alfies, servingSize: "125ml", priceGbp: 4.45, menuOnly: undefined };
    expect(authoritativeBundleRows(parseUkPriceBundleRows(packUkPriceBundleRows([glass])))).toHaveLength(1);
  });

  it("keeps older taps, alcohol-free pints, wines and soft drink measures on their own menus", () => {
    const zeals = {
      ...listed, venueId: "venue-uk-n4898407400", name: "Bell & Crown", publisher: "cdn-bellandcrown.b-cdn.net",
      sourceUrl: "https://cdn-bellandcrown.b-cdn.net/wp-content/uploads/2026/07/BC-Drinks.pdf", menuOnly: true,
    };
    const henrys = {
      ...listed, venueId: "venue-uk-w617645074", publisher: "sirhenrys.co.uk",
      sourceUrl: "https://www.sirhenrys.co.uk/_files/ugd/3d23b7_6017f6d2f9b64b678da6439878c95abb.pdf", menuOnly: true,
    };
    const shoogly = {
      ...listed, venueId: "venue-uk-n41483839", publisher: "theshooglypeg.co.uk",
      sourceUrl: "https://theshooglypeg.co.uk/wp-content/uploads/2025/09/Drinks_menu_shoogly_june_25.pdf",
      category: "wine", drinkLabel: "Prosecco", menuOnly: true,
    };
    const menu = [
      { ...zeals, drinkLabel: "Mahou 4.8%", priceGbp: 6.8 },
      { ...zeals, category: "other", drinkLabel: "Thatchers Gold 4.5%", priceGbp: 6 },
      { ...zeals, category: "other", drinkLabel: "Kicking Goat Cider 4.8%", priceGbp: 6 },
      {
        ...listed, venueId: "venue-uk-w123982212", publisher: "crownmarnhull.com",
        sourceUrl: "https://www.crownmarnhull.com/_files/ugd/48fdc7_ca86a281c95a420e978fde956f935449.pdf",
        category: "wine", drinkLabel: "Prosecco, Lunetta Spumante - Veneto, Italy", servingSize: "200ml", priceGbp: 9, menuOnly: true,
      },
      {
        ...listed, venueId: "venue-uk-w123982212", publisher: "crownmarnhull.com",
        sourceUrl: "https://www.crownmarnhull.com/_files/ugd/48fdc7_ca86a281c95a420e978fde956f935449.pdf",
        category: "alcohol-free", drinkLabel: "Clear Horizon 0.0%", servingSize: "Pint", priceGbp: 6.1, menuOnly: true,
      },
      {
        ...listed, venueId: "venue-uk-n12699215396", publisher: "marketstreethotel.co.uk",
        sourceUrl: "https://www.marketstreethotel.co.uk/media/nor-loft-champagne-and-drinks-menu.pdf",
        category: "wine", drinkLabel: "Port of Leith Tawny Port, Portugal", servingSize: "50ml", priceGbp: 6.5, menuOnly: true,
      },
      {
        ...listed, venueId: "venue-1hkvco4", publisher: "blueboarlondon.com",
        sourceUrl: "https://blueboarlondon.com/app/uploads/2026/11/1BBP-Drinks-Menu-KCAL-Folder-23.11.26-D.pdf",
        category: "alcohol-free", drinkLabel: "HEINEKEN 0.0%", servingSize: "Pint", priceGbp: 7.5, menuOnly: true,
      },
      { ...henrys, drinkLabel: "Muscat - France", category: "wine", servingSize: "50ml", priceGbp: 5.95 },
      { ...henrys, drinkLabel: "Schweppes Tonic", category: "soft-drink", servingSize: "150ml", priceGbp: 2.95 },
      { ...henrys, drinkLabel: "Ginger Beer", category: "soft-drink", servingSize: "375ml", priceGbp: 5.25 },
      { ...shoogly, servingSize: "200ml", priceGbp: 8.75 },
      { ...shoogly, servingSize: "750ml", priceGbp: 25 },
      {
        ...listed, venueId: "venue-uk-n7046989586", publisher: "theprincewilliam.co.uk",
        sourceUrl: "https://www.theprincewilliam.co.uk/wp-content/uploads/2026/02/DRINKS-MENU-2026.pdf",
        drinkLabel: "Guinness 0% Micro-draught", category: "alcohol-free", servingSize: "Pint", priceGbp: 6.5, menuOnly: true,
      },
    ];
    const invalid = menu.flatMap((row) => [
      { ...row, venueId: listed.venueId },
      { ...row, sourceUrl: listed.sourceUrl, publisher: listed.publisher },
      { ...row, drinkLabel: "Another drink" },
      { ...row, menuOnly: undefined },
    ]);
    const parsed = parseUkPriceBundleRows(packUkPriceBundleRows([...menu, ...invalid]));
    expect(parsed).toMatchObject(menu);
    expect(authoritativeBundleRows(parsed)).toEqual([]);
  });

  it("keeps the standalone Pub Exchange importer in sync with the app", () => {
    const rows = [listed, estimate, { ...listed, menuOnly: true, servingSize: "Bottle" }];
    const result = spawnSync("python3", ["-I", "-c", [
      "import json, runpy, sys",
      "unpack = runpy.run_path('scripts/build_pubexchange_prices.py')['bundle_rows']",
      "json.dump([list(unpack(data)) for data in json.load(sys.stdin)], sys.stdout)",
    ].join("\n")], { input: JSON.stringify([rows, packUkPriceBundleRows(rows)]), encoding: "utf8" });
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toStrictEqual([rows, rows]);
  });

  it("refuses a damaged compact file before it can return a partial menu", () => {
    const valid = packUkPriceBundleRows([{ venueId: "one" }, { venueId: "two" }]);
    for (const broken of [
      { ...valid, version: 3 }, { ...valid, layouts: [["__proto__"]] },
      { ...valid, layouts: [["venueId", "venueId"]], rows: [[0, 0, 1]] },
      { ...valid, values: {} }, { ...valid, values: { venueId: [{}] } },
      ...[[0], [0, 0, 1], [2, 0], [0, -1], [0, 2], [0, 0.5], [0, "0"], null]
        .map(codes => ({ ...valid, rows: [[0, 0], codes] })),
    ]) {
      expect(() => expandUkPriceBundleRows(broken)).toThrow(/UK price bundle/);
      expect(() => parseUkPriceBundleRows(broken)).toThrow(/UK price bundle/);
    }
  });
});
