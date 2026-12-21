import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { selectListedPourObservations } from "@/lib/landingNonBeerEligibility";
import { isRecordedPintPrice } from "@/lib/beerPintServing";
import { isLivePintBundleRow } from "@/lib/priceRowEligibility.mjs";
import {
  dedupeSiteHarvestLedgerRows,
  loadCuratedUkBaseOwners,
  normalizeSiteHarvestLedgerRow,
  parseSiteHarvestLedgerText,
  siteHarvestLedgerCollectKey,
  siteHarvestLedgerDuplicateKeys,
} from "@/lib/siteHarvestLedgerCore";
import { defined } from "@/__tests__/helpers/defined";

describe("site harvest ledger", () => {
  const owners = loadCuratedUkBaseOwners();

  it("keeps The Lexington's mixed bottles and cans off the pint pin without inventing a volume", () => {
    const receipt = JSON.parse(readFileSync(join(process.cwd(),
      "data/uk_prices/later_publications/2026-11-22-thelexington-co-uk-pdfs-lexington-drinks-menu-jan-26-pdf.json"), "utf8"));
    expect(receipt.evidence).toMatch(/BOTTLED & CANNED BEERS[\s\S]*?Sol\s+[^£]+£5\.5/);
    const original = structuredClone(receipt.rows);
    const rows = receipt.rows.slice(106, 130).map(normalizeSiteHarvestLedgerRow);
    const packs = rows.filter((row: { servingSize: string }) => row.servingSize === "Bottle or can");
    expect(packs).toHaveLength(21);
    expect(packs.filter((row: { category: string }) => row.category === "beer")).toHaveLength(11);
    for (const pack of packs) {
      const listed = { ...pack, standing: "listed", lane: "site-harvest", publisher: pack.host };
      expect(isLivePintBundleRow(listed)).toBe(false);
      expect(isRecordedPintPrice(listed)).toBe(false);
    }
    const sol = receipt.rows[112];
    expect(sol).toMatchObject({ drinkLabel: "Sol", servingSize: "unknown", priceGbp: 5.5 });
    expect(normalizeSiteHarvestLedgerRow(sol)).toEqual({ ...sol, servingSize: "Bottle or can" });
    for (const change of [
      { sourceUrl: "https://example.org/beer" }, { venueId: "another-venue" }, { observedAt: "2026-11-23" },
      { servingSize: "330ml" }, { priceColumn: 2 }, { drinkLabel: "Cruzcampo" },
    ]) expect(normalizeSiteHarvestLedgerRow({ ...sol, ...change })).toEqual({ ...sol, ...change });
    expect(receipt.rows).toEqual(original);
    const pairs = receipt.rows.filter((row: { priceColumn?: number; drinkLabel: string }) => row.priceColumn &&
      ["Signature Haze Machine", "Jubel Peach", "Lucky Saint"].includes(row.drinkLabel));
    expect(pairs).toHaveLength(6);
    const menu = pairs.map((row: typeof sol) => ({
      ...normalizeSiteHarvestLedgerRow(row), standing: "listed", lane: "site-harvest", publisher: row.host,
    }));
    expect(selectListedPourObservations(menu, new Map([[sol.venueId, { borough: "Islington" }]]), () => true)
      .af[sol.venueId]).toBeUndefined();
    for (const [index, pair] of pairs.entries()) {
      expect(menu[index]).toMatchObject({ priceColumn: pair.priceColumn, servingSize: "unknown", menuOnly: true });
    }
  });

  it("corrects the two recorded cocktail recipes without changing their evidence", () => {
    for (const drinkLabel of [
      "BELFAST COFFEE Bán Poitín, Cold Brew Coffee, Cream, Demerara, Nutmeg",
      "Morgan Spiced, Sugar Syrup, Strawberry purée, Fresh Lime blended with Ice",
    ]) {
      const row = { category: "beer", drinkLabel, priceGbp: 8.5 };
      expect(normalizeSiteHarvestLedgerRow(row)).toEqual({ ...row, category: "cocktail" });
      expect(row.category).toBe("beer");
    }
    expect(normalizeSiteHarvestLedgerRow({ category: "beer", drinkLabel: "Hogs Back TEA" }).category).toBe("beer");
  });

  it("classifies recorded cider servings as other without changing their evidence", () => {
    const cider = {
      venueId: "venue-uk-n1", category: "beer", drinkLabel: "Blush Cider",
      servingSize: "pint", priceGbp: 6.5, sourceUrl: "https://example.com/menu",
      observedAt: "2026-12-03T01:54:49.751Z",
    };
    const bottle = { ...cider, drinkLabel: undefined, drinkName: "Aspall Cyder", servingSize: "bottle" };
    expect(dedupeSiteHarvestLedgerRows([cider, bottle], owners)).toEqual([
      { ...bottle, category: "other" }, { ...cider, category: "other" },
    ]);
    expect(normalizeSiteHarvestLedgerRow({ ...cider, drinkLabel: "Beer and Cider Lager" }).category).toBe("beer");
    expect(cider.category).toBe("beer");
  });

  it("classifies evidenced cider labels across servings and preserves other categories", () => {
    const labels = [
      "Strongbow", "Old Mout", "Old Mount Berries & Cherries", "Old Mout Berries & Cherries",
      "Old Mout Strawberry Apple", "Old Mout Kiwi & Lime", "Old Mout Mango & Passion Fruit",
      "Bulmers", "Bulmers Original", "Magners 568ml", "Stowford Press",
    ];
    for (const label of labels) {
      for (const servingSize of ["pint", "half pint", "500ml"]) {
        const row = { category: "beer", drinkLabel: label, servingSize, priceGbp: 5, observedAt: "2026-12-03" };
        expect(normalizeSiteHarvestLedgerRow(row)).toEqual({ ...row, category: "other" });
        expect(normalizeSiteHarvestLedgerRow({ ...row, category: "alcohol-free" }).category).toBe("alcohol-free");
        expect(normalizeSiteHarvestLedgerRow({ ...row, drinkLabel: undefined, drinkName: label }).category).toBe("other");
      }
    }
    expect(normalizeSiteHarvestLedgerRow({ category: "beer", drinkLabel: "Strongbow cocktail" }).category).toBe("beer");
  });

  it("classifies known cider brands and the printed Inches spelling", () => {
    for (const label of ["Inches", "Inch's", "Thatchers Gold", "Rekorderlig Strawberry Lime", "Henry Westons Vintage",
      "KOPPARBERG CRISP APPLE", "Koppaberg Strawberry & Lime", "Rattler Peach", "Lilley’s Peach", "Pulpt Level",
      "Sandford Orchards Devon Mist", "DEVON MIST 4.5% Medium cloudy and fruity Pint"]) {
      expect(normalizeSiteHarvestLedgerRow({ category: "beer", drinkLabel: label }).category).toBe("other");
    }
    expect(normalizeSiteHarvestLedgerRow({ category: "beer", drinkLabel: "Strongbow cocktail" }).category).toBe("beer");
    const gin = { category: "beer", drinkLabel: "Tanqueray Flor di Sevilla 0.0%", sourceUrl: "https://www.bedfordarms.co.uk/food-drinks/" };
    expect(normalizeSiteHarvestLedgerRow(gin).category).toBe("alcohol-free");
    expect(normalizeSiteHarvestLedgerRow({ ...gin, sourceUrl: "https://example.com/menu" }).category).toBe("beer");
  });

  it("classifies the drink rather than a mixed beer and cider heading", () => {
    for (const heading of ["Draught Beer and Cider", "Draught Beer & Cider", "Cider and Beer", "Cider & Beer"]) {
      for (const field of ["drinkLabel", "drinkName"] as const) {
        for (const [name, category] of [["Madri Pint:", "beer"], ["Strongbow Pint", "other"]] as const) {
          const row = { category: "beer", [field]: `Menu ${heading} ${name}` };
          expect(normalizeSiteHarvestLedgerRow(row).category).toBe(category);
        }
      }
    }
  });

  it("keeps unmeasured price columns separate when a later reading replaces one column", () => {
    const first = {
      venueId: "venue-test", category: "whisky", drinkLabel: "Evan Williams Black Label",
      servingSize: "unknown", priceColumn: 1, priceGbp: 5.4,
      observedAt: "2026-11-22T18:50:55.569Z",
      sourceUrl: "https://thelexington.co.uk/pdfs/Lexington-Drinks-Menu-JAN-26.pdf",
    };
    const second = { ...first, priceColumn: 2, priceGbp: 9.4 };
    const reread = { ...first, priceGbp: 6, observedAt: "2026-11-23T18:50:55.569Z" };
    const rows = dedupeSiteHarvestLedgerRows([first, second, reread], owners);
    expect(rows).toEqual([reread, second]);
    expect(siteHarvestLedgerDuplicateKeys(rows, owners)).toEqual([]);
  });

  it("dedupes on the same collect key the bundle builder uses", () => {
    const older = {
      venueId: "venue-uk-n1",
      category: "beer",
      priceGbp: 5.5,
      observedAt: "2026-09-01T00:00:00.000Z",
      sourceUrl: "https://example.com/menu",
      host: "example.com",
    };
    const newer = { ...older, priceGbp: 6.2, observedAt: "2026-09-21T00:00:00.000Z" };
    const out = dedupeSiteHarvestLedgerRows([older, newer], owners);
    expect(out).toHaveLength(1);
    expect(defined(out[0]).observedAt).toBe(newer.observedAt);
  });

  it("keeps The Gate's unmeasured beers as pints when a later reading states an unknown measure", () => {
    const gate = {
      venueId: "venue-uk-n6802062642",
      category: "beer",
      sourceUrl: "https://thegateglasgow.com",
      host: "thegateglasgow.com",
      observedAt: "2026-11-13T03:14:33.972Z",
    };
    const older = [
      { ...gate, drinkLabel: "Drygate Gladeye IPA", priceGbp: 5.3 },
      { ...gate, drinkLabel: "Drygate Kelvin Pilsner", priceGbp: 5 },
      { ...gate, drinkLabel: "Guinness", priceGbp: 5.5 },
    ];
    const unknown = older.map((row) => ({
      ...row, servingSize: "unknown", observedAt: "2026-12-02T20:02:21.549Z",
    }));
    const out = dedupeSiteHarvestLedgerRows([...older, ...unknown], owners);
    expect(out.filter(isLivePintBundleRow).map((row) => [row.drinkLabel, row.priceGbp, row.observedAt]))
      .toEqual(expect.arrayContaining(older.map((row) => [row.drinkLabel, row.priceGbp, row.observedAt])));
    expect(out.filter(isLivePintBundleRow)).toHaveLength(3);
  });

  it("preserves separate explicit servings and collapses only a repeated serving", () => {
    const base = {
      venueId: "venue-uk-n1",
      category: "wine",
      drinkLabel: "House Chardonnay",
      observedAt: "2026-09-29T10:40:17.846Z",
      sourceUrl: "https://www.sydneyarmschelsea.com/menu/",
      host: "www.sydneyarmschelsea.com",
    };
    const rows = [
      { ...base, servingSize: "125ml", priceGbp: 5.5 },
      { ...base, servingSize: "250ml", priceGbp: 11 },
      { ...base, servingSize: "Btl", priceGbp: 31.5 },
      { ...base, priceGbp: 9 },
      { ...base, servingSize: "125ml", priceGbp: 6 },
    ];
    const out = dedupeSiteHarvestLedgerRows(rows, owners);
    expect(out).toHaveLength(4);
    expect(out.map((row) => [row.servingSize, row.priceGbp])).toEqual([
      [undefined, 9], ["125ml", 6], ["250ml", 11], ["Btl", 31.5],
    ]);
    expect(siteHarvestLedgerDuplicateKeys(out, owners)).toEqual([]);
  });

  it("lets a re-read wine row supersede one harvested with its measure in the name", () => {
    const legacy = {
      venueId: "venue-uk-n1",
      category: "wine",
      drinkLabel: "Merlot 175ml",
      priceGbp: 7,
      observedAt: "2026-09-01T00:00:00.000Z",
      sourceUrl: "https://example.com/menu",
      host: "example.com",
    };
    const reread = {
      ...legacy,
      drinkLabel: "Merlot",
      servingSize: "175ml",
      priceGbp: 7.5,
      observedAt: "2026-09-21T00:00:00.000Z",
    };
    expect(siteHarvestLedgerCollectKey(legacy, owners)).toBe(siteHarvestLedgerCollectKey(reread, owners));
    expect(dedupeSiteHarvestLedgerRows([legacy, reread], owners)).toEqual([reread]);
    expect(dedupeSiteHarvestLedgerRows([legacy], owners)).toEqual([
      { ...legacy, drinkLabel: "Merlot", servingSize: "175ml" },
    ]);
    const bareMeasure = { ...legacy, drinkLabel: "175ml" };
    expect(dedupeSiteHarvestLedgerRows([bareMeasure], owners)).toEqual([bareMeasure]);
  });

  it("drops a rendered heading's marks from a name, so a re-read lands on the same key", () => {
    const marked = {
      venueId: "venue-uk-n566313869",
      category: "cocktail",
      drinkLabel: "## Margarita A bold blend of Altos Plata Tequila",
      priceGbp: 12,
      observedAt: "2026-09-21T00:00:00.000Z",
      sourceUrl: "https://www.greeneking.co.uk/pubs/greater-london/punch-and-judy/menu",
      host: "greeneking.co.uk",
    };
    const reread = {
      ...marked,
      drinkLabel: "Margarita A bold blend of Altos Plata Tequila",
      observedAt: "2026-10-17T00:00:00.000Z",
    };
    expect(normalizeSiteHarvestLedgerRow(marked).drinkLabel).toBe(reread.drinkLabel);
    expect(siteHarvestLedgerCollectKey(marked, owners)).toBe(siteHarvestLedgerCollectKey(reread, owners));
    expect(dedupeSiteHarvestLedgerRows([marked, reread], owners)).toEqual([reread]);

    // A marked wine name still has its printed measure split off after.
    expect(normalizeSiteHarvestLedgerRow({ ...marked, category: "wine", drinkLabel: "#### Merlot 175ml" }))
      .toEqual(expect.objectContaining({ drinkLabel: "Merlot", servingSize: "175ml" }));
    // Only a leading heading is layout; a # inside a name, or a name of marks
    // alone, is left as written.
    const inside = { ...marked, drinkLabel: "Pint #2 lager" };
    expect(normalizeSiteHarvestLedgerRow(inside)).toBe(inside);
    const bare = { ...marked, drinkLabel: "####" };
    expect(normalizeSiteHarvestLedgerRow(bare)).toBe(bare);
  });

  it("committed site_harvest.jsonl has no duplicate bundle collect keys", () => {
    const text = readFileSync(
      join(process.cwd(), "data/uk_prices/site_harvest.jsonl"),
      "utf8",
    );
    const rows = parseSiteHarvestLedgerText(text);
    expect(siteHarvestLedgerDuplicateKeys(rows, owners)).toEqual([]);
    for (const row of rows) {
      expect(siteHarvestLedgerCollectKey(row, owners)).toBeTruthy();
    }
  });

  it("committed soft-drink ledger excludes robot-refused pages and known alcoholic mislabels", () => {
    const text = readFileSync(
      join(process.cwd(), "data/uk_prices/site_harvest.jsonl"),
      "utf8",
    );
    const rows = parseSiteHarvestLedgerText(text);
    const nicholsonRows = rows.filter((row) => {
      try {
        return typeof row.sourceUrl === "string" &&
          new URL(row.sourceUrl).hostname.toLowerCase().replace(/^www\./, "") === "nicholsonspubs.co.uk";
      } catch {
        return false;
      }
    });
    const refusedSoftDrinkRows = rows.filter(
      (row) => row.category === "soft-drink" && row.robotsDisallowed === true,
    );
    const alcoholicMislabels = rows.filter(
      (row) =>
        row.category === "soft-drink" &&
        /Crabbies Alcoholic ginger beer 3\.4%/i.test(row.drinkLabel ?? ""),
    );
    expect(nicholsonRows).toHaveLength(0);
    expect(refusedSoftDrinkRows).toHaveLength(0);
    expect(alcoholicMislabels).toHaveLength(0);
  });
});
