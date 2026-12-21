import { expandUkPriceBundleRows } from "@/lib/ukPriceBundleStorage";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { type UkPriceBundleRow } from "@/lib/ukPriceBundle";

const ROOT = join(__dirname, "..");

function hostOf(value: string | undefined): string | null {
  try {
    return new URL(value ?? "").hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

describe("site-harvest re-read reconciliation", () => {
  const reconciliation = JSON.parse(
    readFileSync(join(ROOT, "data/uk_prices/site_harvest_reconciliation.json"), "utf8"),
  ) as { laterPublications: Array<{ sourceObservedAt: string; sourceUrl: string }> };

  it("publishes a re-read drink once, not beside its older described label", () => {
    const bundleRows = expandUkPriceBundleRows(JSON.parse(readFileSync(join(ROOT, "public/data/uk_prices/rows.json"), "utf8"))) as UkPriceBundleRow[];
    const greeneKingRereads = new Set(reconciliation.laterPublications
      .filter((later) => later.sourceObservedAt.startsWith("2026-12-02") && hostOf(later.sourceUrl) === "greeneking.co.uk")
      .map((later) => later.sourceUrl));
    expect(greeneKingRereads.size).toBe(26);
    expect(bundleRows.filter((row) => row.lane === "site-harvest" && greeneKingRereads.has(row.sourceUrl ?? "") &&
      row.observedAt.startsWith("2026-09-21")).map((row) => `${row.venueId}: ${row.drinkLabel ?? ""}`)).toEqual([]);
    const byServing = Map.groupBy(bundleRows.filter((row) => row.lane === "site-harvest" && row.drinkLabel),
      (row) => `${row.venueId}|${row.sourceUrl}|${row.servingSize ?? ""}|${row.priceColumn ?? ""}`);
    const twins = [...byServing.values()].flatMap((rows) => rows.flatMap((older) => rows.filter((newer) => {
      const name = newer.drinkLabel!.toLowerCase();
      const label = older.drinkLabel!.toLowerCase();
      return newer.observedAt > older.observedAt && label.startsWith(`${name} `) &&
        label.slice(name.length).trim().split(/\s+/).length >= 3;
    }).map((newer) => `${older.venueId}: ${older.drinkLabel} | ${newer.drinkLabel}`)));
    expect(twins).toEqual([]);
  });
});
