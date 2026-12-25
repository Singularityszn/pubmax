import { expandUkPriceBundleRows } from "@/lib/ukPriceBundleStorage";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { normalizeUkPriceBundleDrinkLabel } from "@/lib/bundleDrinkFields";
import { defined } from "@/__tests__/helpers/defined";
import { expectRegionHarvestRows, insertSortedIdentity, latestAuditedBundle, ledgerSiteHarvestRows, type BundleReconciliation } from "@/__tests__/helpers/siteHarvestBundleAudit";
import {
  normalizeSiteHarvestLedgerRow,
  parseSiteHarvestLedgerText,
  type SiteHarvestLedgerRow,
} from "@/lib/siteHarvestLedgerCore";
import { isHarvestableDrinkUpdateUrl } from "@/lib/harvest/sourcePolicy";
import { pageNamesAnotherBranch } from "@/lib/harvest/ukPriceCrawl";
import { isCategoryQuarantined, type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { isNonDrinkMenuItem } from "@/lib/nonDrinkMenuItem.mjs";
type RowIdentity = {
  sha256: string;
  host: string;
  venueId: string | null;
  category: string | null;
  drinkLabel: string | null;
  priceGbp: number | null;
  sourceUrl: string | null;
  observedAt: string | null;
};
type Decision = {
  before: RowIdentity;
  after: RowIdentity | null;
  disposition: "restore" | "reclassify" | "withdraw";
  reason: string;
  currentMainMapping: {
    status: "mapped" | "absent" | "unresolved";
    reason: string;
    candidateRows: RowIdentity[];
  };
};
type Reconciliation = {
  schemaVersion: number;
  sourceSnapshot: { sha256: string; rowCount: number };
  currentMainSnapshot: {
    commit: string;
    sha256: string;
    rowCount: number;
    preservedOutsideRepository: boolean;
  };
  currentMainComparison: {
    previousCorrectedCommit: string;
    previousCorrectedRows: number;
    previousCorrectedSha256: string;
    currentOnlyRows: number;
    oldOnlyRowsNotOverlaid: number;
    oldOnlyIdentitySha256: string[];
    noOldRowsOverlaid: boolean;
    currentOnlyAudit: {
      rowCount: number;
      retained: number;
      withdrawn: number;
      held: number;
      unexplainedLosses: number;
      rows: Array<RowIdentity & { disposition: "retain" | "withdraw"; reason: string }>;
    };
    withdrawnRows: Array<{
      identity: RowIdentity;
      reason: string;
      baselineMembership: "current-only" | "shared-with-previous-output";
    }>;
    decisionMappingCounts: { mapped: number; absent: number; unresolved: number };
  };
  publishedLanesAudit: {
    drinkPriceUpdateSnapshots: {
      files: Array<{
        path: string;
        before: { sha256: string; rowCount: number; refusedNicholsonRows: number };
        after: { sha256: string; rowCount: number; refusedNicholsonRows: number };
      }>;
      totalRefusedRowsBefore: number;
      totalRefusedRowsAfter: number;
    };
    ukPriceBundle: {
      before: { rows: number; refusedNicholsonRows: number; refusedNicholsonSoftDrinkRows: number };
      after: {
        rows: number;
        siteHarvestRows: number;
        drinkPriceUpdateRows: number;
        refusedNicholsonRows: number;
      };
    };
  };
  publishedLedger: {
    path: string;
    sha256: string;
    rowCount: number;
    rowIdentitySetSha256: string;
  };
  postReconciliationPublication: {
    sourceCaptureSha256: string;
    sourceObservedAt: string;
    sourceUrl: string;
    supersededRowSha256: string;
    currentLedger: { sha256: string; rowCount: number; rowIdentitySetSha256: string };
    currentBundle: { rowCount: number; siteHarvestRows: number };
  };
  laterPublications: Array<{
    sourceEvidencePath: string;
    sourceEvidenceSha256: string;
    sourceUrl: string;
    sourceObservedAt: string;
    addedRows: number;
    currentLedger: { sha256: string; rowCount: number; rowIdentitySetSha256: string };
    currentBundle: { rowCount: number; siteHarvestRows: number };
  }>;
  bundleReconciliations?: BundleReconciliation[];
  /**
   * Bundle rows the builder stopped publishing under a recorded rule. Each
   * row stays in the ledger; the bundle counts are those after the withdrawal.
   */
  bundleWithdrawals?: Array<{
    decidedOn: string;
    rule: string;
    reason: "source-page-names-another-branch" | "insufficient-pint-evidence" | "truncated-menu-price"
      | "category-contradicts-the-page" | "superseded-menu-quote" | "conditional-menu-price" | "non-drink-menu-item"
      | "label-names-no-drink";
    note: string;
    /** How many later publications were recorded when this was decided. */
    afterLaterPublications: number;
    rows: RowIdentity[];
    historicalBundle: { rowCount: number; siteHarvestRows: number };
    currentBundle: { rowCount: number; siteHarvestRows: number };
  }>;
  accounting: {
    refusedNicholsonRows: number;
    knownMisclassifiedWithdrawals: number;
    currentMainCrabbiesWithdrawals: number;
    additionalCurrentEquivalentWithdrawals: number;
    unchangedTrustedRestorations: number;
    alcoholFreeReclassifications: number;
    reviewedAdditionalRows: number;
    mappedPriorDecisions: number;
    absentPriorDecisions: number;
    unresolvedPriorDecisions: number;
    currentMainRows: number;
    currentOnlyRows: number;
    currentOnlyRowsRetained: number;
    currentOnlyRowsWithdrawn: number;
    sharedPreviousOutputRowsWithdrawn: number;
    oldOnlyRowsNotOverlaid: number;
    publishedRows: number;
    unexplainedLosses: number;
  };
  refusedNicholsonIdentitySha256: string[];
  knownMisclassifiedWithdrawals: Array<{
    before: RowIdentity;
    after: null;
    disposition: "withdraw";
    reason: string;
  }>;
  additionalRowDecisions: Decision[];
};

const ROOT = join(__dirname, "..");
const LEDGER_PATH = join(ROOT, "data/uk_prices/site_harvest.jsonl");
const REPORT_PATH = join(ROOT, "data/uk_prices/site_harvest_reconciliation.json");

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function rowIdentitySha256(row: SiteHarvestLedgerRow): string {
  const canonicalRow = Object.fromEntries(
    Object.entries(row).sort(([left], [right]) => left.localeCompare(right)),
  );
  return sha256(JSON.stringify(canonicalRow));
}

function hostOf(value: string | undefined): string | null {
  try {
    return new URL(value ?? "").hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

describe("site-harvest withdrawal reconciliation", () => {
  const ledgerText = readFileSync(LEDGER_PATH, "utf8");
  const bundleText = readFileSync(join(ROOT, "public/data/uk_prices/rows.json"), "utf8");
  const bundleRows = expandUkPriceBundleRows(JSON.parse(bundleText)) as UkPriceBundleRow[];
  const rows = parseSiteHarvestLedgerText(ledgerText);
  const reconciliation = JSON.parse(
    readFileSync(REPORT_PATH, "utf8"),
  ) as Reconciliation;
  const currentIdentityHashes = new Set(rows.map(rowIdentitySha256));

  it("withdraws unbound and misclassified November menu observations from every published record", () => {
    const publications = reconciliation.laterPublications.filter(
      (publication) => publication.sourceObservedAt.startsWith("2026-11-22"),
    );
    const evidenceRows = publications.flatMap((publication) =>
      (JSON.parse(readFileSync(join(ROOT, publication.sourceEvidencePath), "utf8")) as {
        rows: SiteHarvestLedgerRow[];
      }).rows,
    );
    const withdrawnObservations = [
      ["crownofbromley.co.uk", "Bombay Aloo"],
      ["crownofbromley.co.uk", "Tequila Sunrise"],
      ["crownofbromley.co.uk", "Champagne Bellini"],
      ["richardthefirst.co.uk", "Blood Orange Paloma"],
      ["richardthefirst.co.uk", "Pomegranate Gin Fizz"],
      ["richardthefirst.co.uk", "Raspberry & Rose"],
      ["thealbionpub.com", "MORETTI 0.0"],
      ["thealbionpub.com", "TEQUILA ROSE"],
      ["thebearoxshott.co.uk", "Gin Fizz"],
      ["thebearoxshott.co.uk", "Raspberry & Rose"],
      ["theprincealfred.com", "Mixed Heritage Squash"],
      ["georgeanddragonacton.co.uk", "The Wrong-Un Cabernet Sauvignon / Shiraz, Australia"],
    ].map(([host, label]) => `${host}|${label?.toLowerCase()}`);
    const unboundUrl = "https://www.mr-foggs.com/mr-foggs-hat-tavern/menus/";
    expect(publications.some((publication) => publication.sourceUrl === unboundUrl)).toBe(false);
    for (const representation of [rows, bundleRows, evidenceRows]) {
      const additions = representation.filter((row) => row.observedAt?.startsWith("2026-11-22"));
      expect(additions.filter((row) => row.sourceUrl === unboundUrl)).toEqual([]);
      expect(additions.filter((row) => withdrawnObservations.includes(
        `${hostOf(row.sourceUrl ?? undefined)}|${(row.drinkLabel ?? "").replace(/\s*\|$/, "").toLowerCase()}`,
      ))).toEqual([]);
    }
  });

  it("preserves the Crown bottled servings in each published representation", () => {
    const sourceUrl = "https://crownofbromley.co.uk/wp-content/uploads/2025/05/Crown-of-Bromley-Menu-2025-Online.pdf";
    const publication = defined(reconciliation.laterPublications.find((item) => item.sourceUrl === sourceUrl));
    const saved = JSON.parse(readFileSync(join(ROOT, publication.sourceEvidencePath), "utf8")) as {
      rows: SiteHarvestLedgerRow[];
    };
    for (const representation of [rows, saved.rows, bundleRows]) {
      const bottles = representation.filter((row) => row.sourceUrl === sourceUrl &&
        row.observedAt?.startsWith("2026-11-22") && ["Guiness 0%", "Heineken", "Heineken 0%", "Koppaberg 0% (500ml)", "Peroni 0%", "Stella"].includes(row.drinkLabel ?? ""));
      expect(bottles.sort((left, right) => (left.drinkLabel ?? "").localeCompare(right.drinkLabel ?? ""))
        .map((row) => [row.drinkLabel, row.priceGbp, row.servingSize])).toEqual([
        ["Guiness 0%", 4.85, "bottle"], ["Heineken", 4.35, "bottle"], ["Heineken 0%", 3.85, "bottle"],
        ["Koppaberg 0% (500ml)", 4.3, "500ml bottle"], ["Peroni 0%", 3.85, "bottle"], ["Stella", 4.35, "bottle"],
      ]);
    }
  });

  it("accounts for every current-only and removed row without overlaying old-only data", () => {
    const audit = reconciliation.currentMainComparison.currentOnlyAudit;
    const auditHashes = audit.rows.map((row) => row.sha256);
    const retainedHashes = audit.rows
      .filter((row) => row.disposition === "retain")
      .map((row) => row.sha256);
    const withdrawnHashes = audit.rows
      .filter((row) => row.disposition === "withdraw")
      .map((row) => row.sha256);

    expect(audit.rows).toHaveLength(573);
    expect(new Set(auditHashes).size).toBe(573);
    expect(audit.retained).toBe(570);
    expect(audit.withdrawn).toBe(3);
    expect(audit.held).toBe(0);
    expect(audit.retained + audit.withdrawn + audit.held).toBe(audit.rowCount);
    expect(audit.unexplainedLosses).toBe(0);
    for (const hash of retainedHashes) {
      expect(currentIdentityHashes.has(hash)).toBe(
        hash !== reconciliation.postReconciliationPublication.supersededRowSha256,
      );
    }
    for (const row of audit.rows.filter((item) => item.disposition === "retain")) {
      expect(isHarvestableDrinkUpdateUrl(row.sourceUrl)).toBe(true);
    }
    for (const hash of withdrawnHashes) {
      expect(currentIdentityHashes.has(hash)).toBe(false);
    }

    const oldOnly = reconciliation.currentMainComparison.oldOnlyIdentitySha256;
    expect(oldOnly).toHaveLength(302);
    expect(new Set(oldOnly).size).toBe(302);
    expect(reconciliation.currentMainComparison.noOldRowsOverlaid).toBe(true);
    for (const hash of oldOnly) {
      expect(currentIdentityHashes.has(hash)).toBe(false);
    }

    const removals = reconciliation.currentMainComparison.withdrawnRows;
    expect(removals).toHaveLength(4);
    expect(
      removals.filter((row) => row.baselineMembership === "current-only"),
    ).toHaveLength(3);
    expect(
      removals.filter(
        (row) => row.baselineMembership === "shared-with-previous-output",
      ),
    ).toHaveLength(1);
    for (const row of removals) {
      expect(row.identity.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(row.reason.trim().length).toBeGreaterThan(0);
      expect(currentIdentityHashes.has(row.identity.sha256)).toBe(false);
    }
  });

  it("accounts for each later publication without replacing the historical ledger", async () => {
    const lines = ledgerText.trimEnd().split("\n");
    // One row per line, so the rows parsed from a prefix of lines are that prefix of `rows`.
    expect(lines).toHaveLength(rows.length);
    const prefixEntries = lines.map((line) => ({
      line,
      identity: rowIdentitySha256(JSON.parse(line) as SiteHarvestLedgerRow),
    }));
    let previousCount = reconciliation.postReconciliationPublication.currentLedger.rowCount;
    const prefixHash = createHash("sha256");
    const sortedPrefixIdentities: string[] = [];
    let prefixCount = 0;
    const extendPrefix = (count: number) => {
      for (const { line, identity } of prefixEntries.slice(prefixCount, count)) {
        prefixHash.update(`${line}\n`);
        insertSortedIdentity(sortedPrefixIdentities, identity);
        prefixCount += 1;
      }
    };
    extendPrefix(previousCount);
    for (const publication of reconciliation.laterPublications) {
      const evidenceText = readFileSync(join(ROOT, publication.sourceEvidencePath), "utf8");
      const evidence = JSON.parse(evidenceText) as { rows: SiteHarvestLedgerRow[] };
      expect(sha256(evidenceText)).toBe(publication.sourceEvidenceSha256);
      expect(publication.currentLedger.rowCount).toBe(previousCount + publication.addedRows);
      const additions = rows.slice(previousCount, publication.currentLedger.rowCount);
      expect(additions).toEqual(evidence.rows);
      expect(additions).toHaveLength(publication.addedRows);
      expect(additions.every((row) =>
        row.sourceUrl === publication.sourceUrl && row.observedAt === publication.sourceObservedAt,
      )).toBe(true);
      extendPrefix(publication.currentLedger.rowCount);
      expect(publication.currentLedger).toEqual({
        sha256: prefixHash.copy().digest("hex"),
        rowCount: prefixCount,
        rowIdentitySetSha256: sha256(`${sortedPrefixIdentities.join("\n")}\n`),
      });
      previousCount = publication.currentLedger.rowCount;
    }
    expect(rows.length).toBe(previousCount);
    const latest = reconciliation.laterPublications.at(-1);
    expect(latest).toBeDefined();
    // A bundle withdrawal recorded after the last publication is the newest
    // record of the bundle.
    const withdrawal = reconciliation.bundleWithdrawals?.at(-1);
    const priorBundle = withdrawal && withdrawal.afterLaterPublications === reconciliation.laterPublications.length
      ? withdrawal.currentBundle : latest?.currentBundle;
    await expectRegionHarvestRows(bundleRows);
    const latestBundle = latestAuditedBundle(reconciliation.bundleReconciliations, reconciliation.laterPublications.length,
      reconciliation.bundleWithdrawals?.length ?? 0, latest?.currentLedger, priorBundle, bundleText);
    // Only the site-harvest count is this audit's to hold. The modelled
    // estimates follow the base layer and the Guinndex lane is its own, so the
    // bundle's total moves without any site-harvest publication.
    expect(latestBundle?.siteHarvestRows).toBe(ledgerSiteHarvestRows(bundleRows).length);
  });

  it("withdraws a bundle row only under a recorded rule, and keeps it in the ledger", () => {
    const ledgerByIdentity = new Map(rows.map((row) => [rowIdentitySha256(row), row]));
    const laterSources = new Set(
      reconciliation.laterPublications.map((later) => `${later.sourceUrl}|${later.sourceObservedAt}`),
    );
    let historical = reconciliation.postReconciliationPublication.currentBundle;
    let previous: NonNullable<Reconciliation["bundleWithdrawals"]>[number] | null = null;
    for (const withdrawal of reconciliation.bundleWithdrawals ?? []) {
      expect(withdrawal.rows.length).toBeGreaterThan(0);
      for (const identity of withdrawal.rows) {
        const ledgerRow = defined(ledgerByIdentity.get(identity.sha256), `ledger row ${identity.sha256}`);
        expect(ledgerRow).toMatchObject({
          host: identity.host,
          venueId: identity.venueId,
          category: identity.category,
          priceGbp: identity.priceGbp,
          sourceUrl: identity.sourceUrl,
          observedAt: identity.observedAt,
        });
        expect(ledgerRow.drinkLabel ?? null).toBe(identity.drinkLabel);
        const item = normalizeSiteHarvestLedgerRow(ledgerRow);
        const drinkLabel = normalizeUkPriceBundleDrinkLabel(item.drinkLabel ?? item.drinkName) ?? undefined;
        if (withdrawal.reason === "source-page-names-another-branch") {
          expect(pageNamesAnotherBranch(identity.sourceUrl ?? "", { name: ledgerRow.name ?? null })).toBe(true);
        } else if (withdrawal.reason === "non-drink-menu-item") {
          expect(isNonDrinkMenuItem(ledgerRow.drinkLabel ?? ledgerRow.drinkName ?? "")).toBe(true);
        } else {
          expect(["insufficient-pint-evidence", "truncated-menu-price", "category-contradicts-the-page", "superseded-menu-quote", "conditional-menu-price", "label-names-no-drink"]).toContain(withdrawal.reason);
          expect(isCategoryQuarantined({
            venueId: defined(ledgerRow.venueId),
            name: ledgerRow.name ?? null,
            category: defined(ledgerRow.category),
            priceGbp: defined(ledgerRow.priceGbp),
            lane: "site-harvest",
            standing: "listed",
            sourceUrl: ledgerRow.sourceUrl ?? null,
            publisher: ledgerRow.host ?? null,
            observedAt: defined(ledgerRow.observedAt),
            basis: null,
            sampleSize: null,
            drinkLabel,
            servingSize: item.servingSize,
          })).toBe(true);
        }
        expect(bundleRows.some((row) =>
          row.lane === "site-harvest" &&
          row.sourceUrl === identity.sourceUrl &&
          row.observedAt === identity.observedAt &&
          row.category === identity.category &&
          row.priceGbp === identity.priceGbp &&
          row.drinkLabel === drinkLabel && row.servingSize === item.servingSize,
        )).toBe(false);
      }
      // Each recorded row was one published bundle row.
      const base =
        previous && previous.afterLaterPublications === withdrawal.afterLaterPublications
          ? previous.currentBundle
          : reconciliation.laterPublications[withdrawal.afterLaterPublications - 1]?.currentBundle ??
            reconciliation.postReconciliationPublication.currentBundle;
      expect(withdrawal.currentBundle).toEqual({
        rowCount: base.rowCount - withdrawal.rows.length,
        siteHarvestRows: base.siteHarvestRows - withdrawal.rows.length,
      });
      const historicalRows = withdrawal.rows.filter(
        (identity) => !laterSources.has(`${identity.sourceUrl ?? ""}|${identity.observedAt ?? ""}`),
      ).length;
      expect(withdrawal.historicalBundle).toEqual({
        rowCount: historical.rowCount - historicalRows,
        siteHarvestRows: historical.siteHarvestRows - historicalRows,
      });
      historical = withdrawal.historicalBundle;
      previous = withdrawal;
    }
  });
});
