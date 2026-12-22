// Honest data-freshness helpers (Wave S3, tightened by the SEO integrity
// cleanup). The fact layer must stamp every derived stat with WHEN the
// underlying prices were collected — never a fabricated "live" timestamp and
// never a build artifact dressed up as a collection date.
//
// Two distinct signals, deliberately kept apart:
//   • PINT_DATASET_OBSERVED_AT — the dataset's real collection date. Drives
//     every dataset-wide "collected" stamp and the JSON-LD dates. One pub's
//     listed price is dated by its own row's `scraped_at_values`
//     (`answerEvidenceFor` in lib/landingHero.ts), never by this, because a
//     re-collection re-dates only the rows its source still states.
//   • The bundled file's mtime says only "this file was last written" (builds,
//     re-exports), never when prices were collected; app/sitemap.ts derives its
//     `lastModified` from that mtime with its own local helper.
//
// Pure formatters live in lib/dataFreshnessFormat.ts. This module re-exports
// them for compatibility. Formatter-only callers import that leaf directly
// to avoid loading the data file.

import pintFreshness from "@/data/pint_dataset_freshness.json";

export { formatMonthYear, formatObservedDate, formatObservedDayShort, formatSnapshotFrom, isoDate, SNAPSHOT_CAPTION_PREFIX } from "@/lib/dataFreshnessFormat";

/** The bundled London pint-price dataset every borough/index page reads. */
export const PINT_DATASET_FILE = "pint_prices_app_dataset.json";

/**
 * The bundled dataset's NEGLECT ceiling, copied from the freshness registry:
 * how long the bundle may go un-re-collected before the release gate alarms
 * (scripts/check_freshness.mjs, run by the freshness job in CI).
 *
 * It must never decide what a drinker is told about a price: a price does not
 * age out.
 */
export const PINT_DATASET_STALENESS_BUDGET_DAYS = pintFreshness.stalenessBudgetHours / 24;

/**
 * The calendar day the bundled dataset's prices were collected. Drives every
 * user-facing "collected" stamp and the JSON-LD dates.
 *
 * The freshness registry (data/freshness_registry.json, `pint_prices`) is the
 * source of truth. The browser imports a two-value copy of that entry, because
 * the whole registry is 34 KB. scripts/export_app_dataset_json.py
 * --collected-at writes both files, and a drift test holds them equal.
 *
 * The stamp is anchored at NOON UTC, so no timezone conversion can move the
 * day: London (BST or GMT) and the ISO date always name the same one.
 */
export const PINT_DATASET_OBSERVED_AT = new Date(pintFreshness.collectedAt);
