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

  it("reads the Railway Arms pint column first and the Clerk & Well half column first", () => {
    const text = readFileSync(join(process.cwd(), "data/uk_prices/operator_menus_2026_12.jsonl"), "utf8");
    const menu = parseSiteHarvestLedgerText(text.split("\n")
      .filter((line) => /"venue-uk-(?:n261743426|n95070440|w70298958)"/.test(line)).join("\n"));
    expect(siteHarvestLedgerDuplicateKeys(menu, owners)).toEqual([]);
    const railway = menu.filter((row) => row.venueId === "venue-uk-n261743426" && row.observedAt === "2026-04-02");
    const clerk = menu.filter((row) => row.sourceUrl?.endsWith("c20749_9bdc9f4fb7074583b4a66acee9a937cf.pdf"));
    const antrobus = menu.filter((row) => row.sourceUrl?.endsWith("Winter-Drinks-List-ARMS-DEC-2026.pdf"));
    const pint = (row: (typeof menu)[number]) => {
      const item = normalizeSiteHarvestLedgerRow(row);
      if (!item.category) throw new Error("Expected a drink category");
      return isRecordedPintPrice({ ...item, category: item.category, standing: "listed" });
    };
    const sanMiguel = railway.filter((row) => row.drinkLabel === "San Miguel");
    expect(sanMiguel).toHaveLength(2);
    expect(sanMiguel.find(pint)).toMatchObject({ servingSize: "Pint", priceGbp: 6.2 });
    expect(sanMiguel.find((row) => row.servingSize === "Half pint")).toMatchObject({ priceGbp: 3.1, menuOnly: true });
    expect(railway.filter(pint)).toHaveLength(9);
    expect(railway.filter(pint).some((row) => row.drinkLabel === "Guinness")).toBe(false);
    expect(clerk.find((row) => row.drinkLabel === "Guinness")).toMatchObject({
      category: "beer", servingSize: "Half pint", priceGbp: 3.65, menuOnly: true,
    });
    expect(clerk.filter((row) => row.drinkLabel === "Heineken 0.0%")).toMatchObject([
      { category: "alcohol-free", servingSize: "Half pint", priceGbp: 3.5 },
      { category: "alcohol-free", servingSize: "Pint", priceGbp: 6.8 },
    ]);
    expect(clerk.filter(pint)).toEqual([]);
    expect(antrobus.filter((row) => row.drinkLabel === "Henners Pinot Gris")).toMatchObject([
      { servingSize: "125ml", priceGbp: 7.8 }, { servingSize: "175ml", priceGbp: 9.8 },
      { servingSize: "250ml", priceGbp: 13.1 },
    ]);
    expect(antrobus.find((row) => row.drinkLabel === "Hunter’s London Dry")).toMatchObject({
      servingSize: "25ml with tonic", priceGbp: 8.1,
    });
    expect(antrobus.filter(pint)).toEqual([]);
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
    expect(menu.filter((row) => row.menuOnly && row.servingSize === "Pint (assumed)")).toMatchObject([
      { drinkLabel: "Mulled Cider", category: "other", priceGbp: 6.5, sizeBasis: "user-default-pint" },
      { drinkLabel: "Guinness 0%", category: "alcohol-free", priceGbp: 6.6, sizeBasis: "user-default-pint" },
      { drinkLabel: "Lucky Saint", category: "alcohol-free", priceGbp: 6.5, sizeBasis: "user-default-pint" },
    ]);
  });

  it("ranks the printed Birmingham pints and keeps assumed beer and cider servings on the menu", () => {
    const text = readFileSync(join(process.cwd(), "data/uk_prices/operator_menus_2026_12.jsonl"), "utf8");
    const editions = new Map([
      ["venue-bhm-1wqg66y", "2026-12-28T18:00:39.209Z"],
      ["venue-uk-n7106966901", "2026-12-28T17:58:27.045Z"],
      ["venue-uk-n11033582928", "2026-12-28T23:21:17.860Z"],
      ["venue-uk-w1060467398", "2026-12-28T21:32:38.594Z"],
    ]);
    const menu = parseSiteHarvestLedgerText(text).filter((row) =>
      row.venueId && row.observedAt && editions.get(row.venueId) === row.observedAt);
    const pints = menu.filter((row) => {
      const item = normalizeSiteHarvestLedgerRow(row);
      return item.category && isRecordedPintPrice({ ...item, category: item.category, standing: "listed" });
    });
    const birmingham = pints.filter((row) => row.venueId === "venue-bhm-1wqg66y");

    expect(birmingham).toHaveLength(13);
    expect(Math.min(...birmingham.map((row) => row.priceGbp ?? 0))).toBe(5.4);
    // A split menu date made the £4.40 handpull hide the £4 pint at the same bar.
    const frankland = pints.filter((row) => row.venueId === "venue-uk-w1060467398");
    expect(frankland).toHaveLength(8);
    expect(frankland).toContainEqual(expect.objectContaining({ drinkLabel: "John Smith's", priceGbp: 4 }));
    // A later operator menu displaces older directory prices, including an identical Guinness pint.
    expect(pints).toContainEqual(expect.objectContaining({
      venueId: "venue-uk-n11033582928", drinkLabel: "Guinness", servingSize: "Pint", priceGbp: 7.25,
    }));
    expect(menu).toContainEqual(expect.objectContaining({
      venueId: "venue-uk-n11033582928", drinkLabel: "Stello Pinot Grigio (Bio/V) (ITA)", servingSize: "175ml", priceGbp: 9,
    }));
    const assumed = menu.filter((row) => row.servingSize === "Pint (assumed)");
    expect(assumed).toHaveLength(12);
    for (const row of assumed) {
      expect(row).toMatchObject({ menuOnly: true, sizeBasis: "user-default-pint" });
      expect(pints).not.toContain(row);
    }
    expect(siteHarvestLedgerDuplicateKeys(menu, owners)).toEqual([]);
  });

  it("retains the Stag's pitcher total separately from its unmeasured draught beer", () => {
    const text = readFileSync(join(process.cwd(), "data/uk_prices/operator_menus_2026_12.jsonl"), "utf8");
    const menu = parseSiteHarvestLedgerText(text).filter((row) =>
      row.venueId === "venue-uk-w221020361" && row.observedAt === "2026-12-28T20:02:05.293Z",
    );
    const pitchers = menu.filter((row) => row.servingSize === "4 pint pitcher");
    expect(pitchers).toHaveLength(11);
    expect(pitchers.every((row) => row.menuOnly)).toBe(true);
    const countsAsPint = (row: (typeof menu)[number]) =>
      !!row.category && isRecordedPintPrice({ ...row, category: row.category, standing: "listed" });
    expect(pitchers.some(countsAsPint)).toBe(false);
    expect(pitchers).toContainEqual(expect.objectContaining({ drinkLabel: "Murphy’s", priceGbp: 20 }));
    const draught = menu.filter((row) => row.servingSize === "unknown");
    expect(draught).toHaveLength(4);
    expect(draught.every(countsAsPint)).toBe(true);
    expect(draught).toContainEqual(expect.objectContaining({
      drinkLabel: "Murphy’s", priceGbp: 4.99, sizeBasis: "user-default-pint",
    }));
    expect(menu).toContainEqual(expect.objectContaining({
      drinkLabel: "Inch’s Riversider", servingSize: "Pint (assumed)", menuOnly: true,
    }));
    expect(menu).toContainEqual(expect.objectContaining({
      drinkLabel: "Lazer Crush 0.0", category: "alcohol-free", servingSize: "Prepackaged", menuOnly: true,
    }));
    expect(siteHarvestLedgerDuplicateKeys(menu, owners)).toEqual([]);
  });

  it("keeps Sir Henry's £4.90 pint when its drinks list replaces the generic stout", () => {
    const text = readFileSync(join(process.cwd(), "data/uk_prices/operator_menus_2026_12.jsonl"), "utf8");
    const menu = parseSiteHarvestLedgerText(text).filter((row) =>
      row.venueId === "venue-uk-w617645074" && row.observedAt === "2026-12-29T00:23:58.436Z",
    );
    const stout = menu.filter((row) => row.drinkLabel === "Iron Wharf Stout");
    expect(stout).toContainEqual(expect.objectContaining({ servingSize: "Half pint", priceGbp: 3.25, menuOnly: true }));
    const pint = stout.find((row) => row.servingSize === "Pint");
    expect(pint?.priceGbp).toBe(4.9);
    expect(pint?.category && isRecordedPintPrice({ ...pint, category: pint.category, standing: "listed" })).toBe(true);
    expect(siteHarvestLedgerDuplicateKeys(menu, owners)).toEqual([]);
  });

  it("keeps the 175ml glasses when the Assheton Arms menu takes precedence over directory entries", () => {
    const text = readFileSync(join(process.cwd(), "data/uk_prices/operator_menus_2026_12.jsonl"), "utf8");
    const menu = parseSiteHarvestLedgerText(text).filter((row) =>
      row.venueId === "venue-uk-w325726412" && row.observedAt === "2026-12-28T17:59:27.117Z",
    );
    for (const label of ["CA DI PONTI GRILLO, SICILY", "LES OLIVIERS MERLOT/MOURVEDRE, FRANCE"]) {
      const servings = menu.filter((row) => row.drinkLabel === label);
      expect(servings).toHaveLength(3);
      expect(servings).toContainEqual(expect.objectContaining({ servingSize: "175ml", priceGbp: 7.3 }));
      expect(servings).toContainEqual(expect.objectContaining({ servingSize: "250ml", priceGbp: 10.2 }));
      expect(servings).toContainEqual(expect.objectContaining({ servingSize: "Bottle", priceGbp: 27.95 }));
    }
  });

  it("retains all eight Walmer Castle pints when the source repeats seven prices", () => {
    const text = readFileSync(join(process.cwd(), "data/uk_prices/operator_menus_2026_12.jsonl"), "utf8");
    const pints = parseSiteHarvestLedgerText(text).filter((row) =>
      row.venueId === "venue-uk-w362240472" && row.observedAt === "2026-12-28T23:51:52.353Z" &&
      row.category === "beer" && row.servingSize === "Pint",
    );
    expect(pints).toHaveLength(8);
    expect(pints).toContainEqual(expect.objectContaining({ drinkLabel: "HEART BREAKER", priceGbp: 5 }));
    expect(pints).toContainEqual(expect.objectContaining({ drinkLabel: "1936 BIÈRE, Appenzell", priceGbp: 7.7 }));
    expect(pints.map((row) => row.priceGbp)).toEqual(expect.arrayContaining([
      5, 6.5, 6.8, 7.7, 7.8, 7.9, 8.2, 8.3,
    ]));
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
