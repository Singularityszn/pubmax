import { expandUkPriceBundleRows } from "@/lib/ukPriceBundleStorage";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { defined } from "@/__tests__/helpers/defined";
import { parseSiteHarvestLedgerText, type SiteHarvestLedgerRow } from "@/lib/siteHarvestLedgerCore";
import {
  authoritativeBundleRows, bundlePricesForCategory, parseUkPriceBundleRows, type UkPriceBundleRow,
} from "@/lib/ukPriceBundle";
import { venueDisplayMenuUpdates } from "@/lib/venuePriceUpdates";
import { isLivePintBundleRow } from "@/lib/priceRowEligibility.mjs";

const ROOT = join(__dirname, "..");

describe("December menu refresh for four London pubs", () => {
  const rows = parseSiteHarvestLedgerText(readFileSync(join(ROOT, "data/uk_prices/site_harvest.jsonl"), "utf8"));
  const reconciliation = JSON.parse(readFileSync(join(ROOT, "data/uk_prices/site_harvest_reconciliation.json"), "utf8")) as {
    laterPublications: Array<{ sourceEvidencePath: string; sourceUrl: string; sourceObservedAt: string }>;
  };

  it("withholds the Albion spirit mixer surcharges while retaining their observations", () => {
    const sourceUrl = "https://www.thealbionpub.com/uploads/drink.pdf?v=1772220206";
    const observedAt = "2026-12-02T20:05:37.035Z";
    const labels = ["DRAFT COKE MIXER", "COKE ZERO MIXER", "LEMONADE MIXER", "SODA WATER MIXER"];
    const publication = defined(reconciliation.laterPublications.find((item) =>
      item.sourceUrl === sourceUrl && item.sourceObservedAt === observedAt,
    ));
    const evidence = JSON.parse(readFileSync(join(ROOT, publication.sourceEvidencePath), "utf8")) as {
      rows: SiteHarvestLedgerRow[];
    };
    const isSurcharge = (row: { sourceUrl?: string | null; observedAt?: string; drinkLabel?: string }) => row.sourceUrl === sourceUrl &&
      row.observedAt === observedAt && labels.includes(row.drinkLabel ?? "");
    for (const representation of [rows, evidence.rows]) {
      const surcharges = representation.filter(isSurcharge);
      expect(surcharges.map((row) => row.drinkLabel).sort()).toEqual([...labels].sort());
      expect(surcharges.every((row) => row.priceGbp === 1.9)).toBe(true);
    }
    const candidates: UkPriceBundleRow[] = rows.filter(isSurcharge).map((row) => ({
      venueId: defined(row.venueId), name: row.name ?? null, category: defined(row.category),
      priceGbp: defined(row.priceGbp), lane: "site-harvest", standing: "listed",
      sourceUrl, publisher: "thealbionpub.com", observedAt, basis: null, sampleSize: null,
      drinkLabel: row.drinkLabel,
    }));
    expect(parseUkPriceBundleRows(candidates)).toEqual([]);
    expect(authoritativeBundleRows(candidates)).toEqual([]);
    expect(parseUkPriceBundleRows(candidates.map((row) => ({ ...row, priceGbp: 3.5 })))).toHaveLength(4);
    expect(parseUkPriceBundleRows(candidates.map((row) => ({ ...row, observedAt: "2026-11-22T18:00:00.000Z" })))).toHaveLength(4);
    const bundleRows = expandUkPriceBundleRows(JSON.parse(readFileSync(join(ROOT, "public/data/uk_prices/rows.json"), "utf8"))) as UkPriceBundleRow[];
    expect(bundleRows.filter(isSurcharge)).toEqual([]);
    for (const path of ["public/data/venues_slim.json", "public/data/venues_slim.cell.51.475_-0.225.json"]) {
      const slim = JSON.parse(readFileSync(join(ROOT, path), "utf8")) as {
        rows: Array<{ id: string; filterHints?: { drinkSubtypes?: string[] } }>;
      };
      const albion = defined(slim.rows.find((row) => row.id === "venue-1qge8u"));
      expect(albion.filterHints?.drinkSubtypes ?? []).not.toContain("soft-drink-coke-zero");
    }
  });

  it("keeps the eleven unmeasured Rebel Inn beers out of pint comparisons", () => {
    const sourceUrl = "https://www.therebelinn.com/drinks";
    const observedAt = "2026-12-02T20:03:24.944Z";
    const menu: Array<[string, number]> = [
      ["Carling", 5.6], ["Grolsch", 5.25], ["Pilsner Urquell", 6.3], ["Peroni", 6.7],
      ["Asahi", 6.8], ["Neck Oil", 6.9], ["Leffe", 7.2], ["Meantime Anytime IPA", 6.6],
      ["Jubel", 6.9], ["Blue Moon", 6.9], ["Guinness", 6.7],
    ];
    const publication = defined(reconciliation.laterPublications.find((item) =>
      item.sourceUrl === sourceUrl && item.sourceObservedAt === observedAt,
    ));
    const evidence = JSON.parse(readFileSync(join(ROOT, publication.sourceEvidencePath), "utf8")) as {
      rows: SiteHarvestLedgerRow[];
    };
    const bundleRows = expandUkPriceBundleRows(JSON.parse(readFileSync(join(ROOT, "public/data/uk_prices/rows.json"), "utf8"))) as UkPriceBundleRow[];
    const isBeer = (row: { sourceUrl?: string | null; observedAt?: string; category?: string }) => row.sourceUrl === sourceUrl &&
      row.observedAt === observedAt && row.category === "beer";
    for (const representation of [rows, evidence.rows, bundleRows]) {
      expect(representation.filter(isBeer).map((row) => [row.drinkLabel, row.priceGbp, row.servingSize]).sort())
        .toEqual(menu.map(([label, price]) => [label, price, "unknown"]).sort());
    }
    const beers = authoritativeBundleRows(bundleRows.filter(isBeer));
    expect(beers).toHaveLength(11);
    expect(beers.filter(isLivePintBundleRow)).toEqual([]);
    const pub = authoritativeBundleRows(bundleRows.filter((row) => row.venueId === "venue-1gyylm3"));
    const pints = pub.filter((row) => row.category === "beer" && isLivePintBundleRow(row));
    expect(pints.filter((row) => row.sourceUrl === sourceUrl)).toEqual([]);
    expect(new Set(pints.map((row) => row.publisher))).toEqual(new Set(["PubWatch UK"]));
    expect(bundlePricesForCategory(pub, "beer").listed).toMatchObject({ priceGbp: 6.5, publisher: "PubWatch UK" });
  });

  it("publishes no figure for the four refreshed pubs below what their December menus print", () => {
    const bundleRows = expandUkPriceBundleRows(JSON.parse(readFileSync(join(ROOT, "public/data/uk_prices/rows.json"), "utf8"))) as UkPriceBundleRow[];
    // The cheapest line each December menu prints per category, read from the captured menu text.
    const menus: Record<string, { pint: number | null; cheapest: Record<string, number> }> = {
      // A PubWatch pint the December menu's unmeasured beers do not contradict.
      "venue-1gyylm3": {
        pint: 6.5,
        cheapest: {
          "alcohol-free": 4, beer: 5.25, gin: 3.3, other: 5.7, rum: 3.3, shot: 3.75,
          "soft-drink": 1.9, vodka: 3.3, whisky: 3.5, wine: 5,
        },
      },
      "venue-1qge8u": {
        pint: 6.2,
        cheapest: {
          "alcohol-free": 5.5, beer: 3.2, cocktail: 7, gin: 4, other: 3.2, rum: 4, shot: 5,
          "soft-drink": 3.5, vodka: 4, whisky: 4, wine: 6.5,
        },
      },
      // A PubWatch pint beside a December menu that prices bottles and cans only.
      "venue-5nr401": {
        pint: 5.8,
        cheapest: {
          "alcohol-free": 5.8, beer: 5, cocktail: 9.5, coffee: 1.5, other: 4, shot: 3.5,
          "soft-drink": 2.1, vodka: 3.5, wine: 4.5,
        },
      },
      "venue-wygnnc": { pint: null, cheapest: { wine: 5.25 } },
    };
    for (const [venueId, menu] of Object.entries(menus)) {
      const pub = authoritativeBundleRows(bundleRows.filter((row) => row.venueId === venueId));
      const cheapest: Record<string, number> = {};
      for (const row of pub) cheapest[row.category] = Math.min(cheapest[row.category] ?? Infinity, row.priceGbp);
      expect({ venueId, cheapest }).toEqual({ venueId, cheapest: menu.cheapest });
      // A listing site may price a pint the pub's own menu does not print.
      const pints = pub.filter((row) => row.category === "beer" && isLivePintBundleRow(row));
      expect({ venueId, pint: pints.length ? Math.min(...pints.map((row) => row.priceGbp)) : null }).toEqual({ venueId, pint: menu.pint });
      expect({ venueId, pint: bundlePricesForCategory(pub, "beer").listed?.priceGbp ?? null }).toEqual({ venueId, pint: menu.pint });
    }
  });
});

it("keeps the printed d’Iatra bottle at Church Street Tavern without accepting lowercase menu fragments", () => {
  const bottle: UkPriceBundleRow = {
    venueId: "venue-uk-w482267185", name: "Church Street Tavern", category: "wine", priceGbp: 52,
    servingSize: "750ml Bottle", drinkLabel: "d’Iatra, Cal Batllet-Marc Ripoll",
    lane: "site-harvest", standing: "listed", publisher: "churchstreettavern.co.uk",
    observedAt: "2026-12-19T11:41:18.168Z", basis: null, sampleSize: null,
    sourceUrl: "https://churchstreettavern.co.uk/wp-content/uploads/2026/11/CST-DrinksList-November26-Web.pdf",
  };
  const updates = venueDisplayMenuUpdates([
    bottle, { ...bottle, drinkLabel: "drinks from the cellar" },
    { ...bottle, drinkLabel: "d’house red" }, { ...bottle, category: "beer" },
  ]);
  expect(updates).toMatchObject([{
    drinkName: "d’Iatra, Cal Batllet-Marc Ripoll", priceGbp: 52, servingSize: "750ml Bottle", category: "wine",
  }]);
});
