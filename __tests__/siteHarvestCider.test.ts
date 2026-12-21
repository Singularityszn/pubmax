import { expandUkPriceBundleRows } from "@/lib/ukPriceBundleStorage";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { defined } from "@/__tests__/helpers/defined";
import { parseSiteHarvestLedgerText, type SiteHarvestLedgerRow } from "@/lib/siteHarvestLedgerCore";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";

const ROOT = join(__dirname, "..");
const rows = parseSiteHarvestLedgerText(readFileSync(join(ROOT, "data/uk_prices/site_harvest.jsonl"), "utf8"));
const reconciliation = JSON.parse(readFileSync(join(ROOT, "data/uk_prices/site_harvest_reconciliation.json"), "utf8")) as {
  laterPublications: Array<{ sourceUrl: string; sourceEvidencePath: string }>;
};

describe("site-harvest cider classification", () => {
  it("publishes the three cited cider pints outside beer", () => {
    const bundle = expandUkPriceBundleRows(JSON.parse(readFileSync(join(ROOT, "public/data/uk_prices/rows.json"), "utf8"))) as UkPriceBundleRow[];
    for (const [source, label, price] of [
      ["londonbeerlab.com", "Wood For the Trees", 6],
      ["thegreatnorthernrailway.co.uk", "Fire Dancer", 5.75],
      ["7e308266", "STOWFORD", 5.9],
    ] as const) {
      const publication = defined(reconciliation.laterPublications.find((item) => item.sourceUrl.includes(source)));
      const evidence = JSON.parse(readFileSync(join(ROOT, publication.sourceEvidencePath), "utf8")) as {
        rows: SiteHarvestLedgerRow[];
        priceEvidence: SiteHarvestLedgerRow[];
      };
      for (const representation of [rows, evidence.rows, evidence.priceEvidence, bundle]) {
        const matching = representation.filter((row) => row.sourceUrl?.includes(source) && row.drinkLabel === label ||
          !("sourceUrl" in row) && row.drinkLabel === label);
        expect(matching).toHaveLength(1);
        expect(matching[0]).toMatchObject({ category: "other", priceGbp: price, servingSize: "pint" });
      }
    }
  });

  it("publishes the Globe low ABV elderflower cider outside beer", () => {
    const label = "Thistly Cross Real Elderflower - low ABV version";
    const publication = defined(reconciliation.laterPublications.find((item) => item.sourceUrl.includes("theglobemarylebone.co.uk")));
    const evidence = JSON.parse(readFileSync(join(ROOT, publication.sourceEvidencePath), "utf8")) as {
      rows: SiteHarvestLedgerRow[];
      priceEvidence: SiteHarvestLedgerRow[];
    };
    const bundle = expandUkPriceBundleRows(JSON.parse(readFileSync(join(ROOT, "public/data/uk_prices/rows.json"), "utf8"))) as UkPriceBundleRow[];
    for (const representation of [rows, evidence.rows, evidence.priceEvidence, bundle]) {
      const matching = representation.filter((row) => row.drinkLabel === label);
      expect(matching).toHaveLength(1);
      expect(matching[0]).toMatchObject({ category: "other", priceGbp: 3.5, servingSize: "440ml" });
    }
  });

});
