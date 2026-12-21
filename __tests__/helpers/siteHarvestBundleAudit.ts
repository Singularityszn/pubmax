import { createHash } from "node:crypto";
import { expect } from "vitest";
import { isValidUkPriceBundleRow, ukPriceBundleStorageRow } from "../../lib/ukPriceBundle";
import { collectRows, regionHarvestBundleRowTest } from "../../scripts/build_uk_price_bundle.mjs";

type Bundle = { rowCount: number; siteHarvestRows: number };
type Ledger = { sha256: string; rowCount: number; rowIdentitySetSha256: string };
export type BundleReconciliation = {
  afterLaterPublications: number;
  afterBundleWithdrawals: number;
  currentLedger: Ledger;
  previousBundle: Bundle;
  currentBundle: Bundle;
  bundleSha256: string;
};

export function latestAuditedBundle(
  reconciliations: BundleReconciliation[] | undefined,
  publicationCount: number,
  withdrawalCount: number,
  ledger: Ledger | undefined,
  priorBundle: Bundle | undefined,
  bundleText: string,
): Bundle | undefined {
  const latest = reconciliations?.at(-1);
  expect(latest?.afterLaterPublications).toBe(publicationCount);
  expect(latest?.afterBundleWithdrawals).toBe(withdrawalCount);
  if (!latest) return undefined;
  const prior = reconciliations?.at(-2);
  const precedingBundle = prior?.afterLaterPublications === publicationCount && prior.afterBundleWithdrawals === withdrawalCount
    ? prior.currentBundle : priorBundle;
  expect(latest.currentLedger).toEqual(ledger);
  expect(latest.previousBundle).toEqual(precedingBundle);
  expect(latest.bundleSha256).toBe(createHash("sha256").update(bundleText).digest("hex"));
  return latest.currentBundle;
}

type BundleRow = { lane: string; sourceUrl?: string | null; observedAt?: string };

/** The site-harvest bundle rows the ledger accounts for. Region scrape pack rows are not ledger rows. */
export function ledgerSiteHarvestRows<Row extends BundleRow>(rows: readonly Row[]): Row[] {
  const fromRegionPack = regionHarvestBundleRowTest();
  return rows.filter((row) => row.lane === "site-harvest" && !fromRegionPack(row));
}

export async function expectRegionHarvestRows(rows: readonly BundleRow[]): Promise<void> {
  const fromRegionPack = regionHarvestBundleRowTest();
  const report = { droppedInvalidRow: 0 };
  const selected = await collectRows(report, new Date().toISOString());
  expect(report.droppedInvalidRow).toBe(0);
  const identities = (items: readonly BundleRow[]) => items.filter(fromRegionPack)
    .map((row) => {
      if (!isValidUkPriceBundleRow(row)) throw new Error("Invalid region price row");
      const entries = Object.entries(ukPriceBundleStorageRow(row));
      return JSON.stringify(Object.fromEntries(entries.sort(([a], [b]) => a.localeCompare(b))));
    })
    .sort();
  expect(identities(rows)).toEqual(identities(selected.rows));
}

export function insertSortedIdentity(identities: string[], identity: string): void {
  let low = 0;
  let high = identities.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (identities[middle]! <= identity) low = middle + 1;
    else high = middle;
  }
  identities.splice(low, 0, identity);
}
