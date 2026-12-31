import { createHash } from "node:crypto";
import { expect } from "vitest";
import { isValidUkPriceBundleRow, ukPriceBundleStorageRow, type UkPriceBundleRow } from "../../lib/ukPriceBundle";
import { ownSiteLaneAudit } from "../../scripts/build_uk_price_bundle.mjs";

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

type BundleRow = UkPriceBundleRow;

export function expectSiteHarvestRows(rows: readonly BundleRow[], ledgerCount: number | undefined): void {
  const report = { droppedInvalidRow: 0 };
  const { fromRegionPack, regionWinners } = ownSiteLaneAudit(report);
  expect(report.droppedInvalidRow).toBe(0);
  const identities = (items: readonly BundleRow[]) => items
    .map((row) => {
      if (!isValidUkPriceBundleRow(row)) throw new Error("Invalid region price row");
      const entries = Object.entries(ukPriceBundleStorageRow(row));
      return JSON.stringify(Object.fromEntries(entries.sort(([a], [b]) => a.localeCompare(b))));
    })
    .sort();
  const published = rows.filter((row) => row.lane === "site-harvest");
  const regional = published.filter(fromRegionPack);
  expect(identities(regional)).toEqual(identities(regionWinners()));
  expect(published.length - regional.length).toBe(ledgerCount);
}
