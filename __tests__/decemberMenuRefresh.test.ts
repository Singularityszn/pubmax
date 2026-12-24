import { expandUkPriceBundleRows } from "@/lib/ukPriceBundleStorage";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { defined } from "@/__tests__/helpers/defined";
import { parseSiteHarvestLedgerText, type SiteHarvestLedgerRow } from "@/lib/siteHarvestLedgerCore";
import {
  authoritativeBundleRows, parseUkPriceBundleRows, type UkPriceBundleRow,
} from "@/lib/ukPriceBundle";
import { venueDisplayMenuUpdates } from "@/lib/venuePriceUpdates";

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
