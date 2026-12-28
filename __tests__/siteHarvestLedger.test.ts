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
  siteHarvestLedgerDuplicateKeys,
} from "@/lib/siteHarvestLedgerCore";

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

  it("keeps Knave of Clubs wine sizes separate and excludes low-alcohol beers from pint rankings", () => {
    const url = "https://www.theknaveofclubs.co.uk/food-and-drink/";
    const text = readFileSync(join(process.cwd(), "data/uk_prices/operator_menus_2026_12.jsonl"), "utf8");
    const menu = parseSiteHarvestLedgerText(text.split("\n").filter((line) => line.includes(url)).join("\n"))
      .filter((row) => row.sourceUrl === url && row.observedAt === "2026-12-28T17:55:18.250Z");

    expect(menu).toHaveLength(60);
    for (const row of menu) {
      expect(row).toMatchObject({ venueId: "venue-f98hs4", osmId: "node/375928100", postcode: "E1 6HT" });
      const item = normalizeSiteHarvestLedgerRow(row);
      if (!item.category) throw new Error("Missing drink category");
      expect(isRecordedPintPrice({ ...item, category: item.category, standing: "listed" })).toBe(false);
    }
    expect(siteHarvestLedgerDuplicateKeys(menu, owners)).toEqual([]);
    expect(menu.filter((row) => row.drinkLabel === "Grillo, Allegri, Sicily, Italy")).toMatchObject([
      { servingSize: "125ml", priceGbp: 7 },
      { servingSize: "175ml", priceGbp: 10 },
      { servingSize: "Bottle", priceGbp: 36, menuOnly: true },
    ]);
    expect(menu.filter((row) => row.servingSize === "Pint")).toMatchObject([
      { drinkLabel: "Mulled Cider", category: "other", priceGbp: 6.5, sizeBasis: "user-default-pint" },
      { drinkLabel: "Guinness 0%", category: "alcohol-free", priceGbp: 6.6, sizeBasis: "user-default-pint" },
      { drinkLabel: "Lucky Saint", category: "alcohol-free", priceGbp: 6.5, sizeBasis: "user-default-pint" },
    ]);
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
