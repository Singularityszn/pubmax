import { deepStrictEqual } from "node:assert/strict";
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

function storageFields(row: UkPriceBundleRow) {
  if (!isValidUkPriceBundleRow(row)) throw new Error("Invalid region price row");
  // JSON stores neither the audit's source symbol nor undefined optional fields.
  return Object.fromEntries(Object.entries(ukPriceBundleStorageRow(row)).filter(([, value]) => value !== undefined));
}

export function expectSiteHarvestRows(rows: readonly UkPriceBundleRow[], ledgerCount: number | undefined): void {
  const report = { droppedInvalidRow: 0 };
  const { regionWinner, regionWinners } = ownSiteLaneAudit(report);
  expect(report.droppedInvalidRow).toBe(0);
  const remaining = regionWinners();
  let ledgerRows = 0;
  for (const row of rows) {
    if (row.lane !== "site-harvest") continue;
    const winner = regionWinner(row);
    if (!winner) {
      ledgerRows++;
      continue;
    }
    if (!remaining.delete(winner)) throw new Error(`Duplicate regional price at ${row.venueId}`);
    deepStrictEqual(storageFields(row), storageFields(winner));
  }
  expect(remaining.size).toBe(0);
  expect(ledgerRows).toBe(ledgerCount);
}
