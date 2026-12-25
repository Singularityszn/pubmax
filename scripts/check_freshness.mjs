// Freshness check — validates every registered artifact's observed/generated
// stamp against its declared staleness budget (data/freshness_registry.json).
//
// Two entry points:
//   • CLI (node scripts/check_freshness.mjs) — prints a table and exits NON-ZERO
//     on any breach (stale) or broken artifact (unknown). This is the owner /
//     ad-hoc gate — a cadence breach here is a real "the data went stale" signal.
//   • evaluateFreshness({ now, rootDir }) — imported by scripts/validate-data.mjs
//     to surface breaches as a WARN without ever failing the build. Cadence is
//     owner-visibility, not a build-break: a late daily cron must never block a
//     code merge, so validate-data only warns. The dedicated CLI is where a
//     non-zero exit lives.
//
// Every resolve and evaluate rule comes from lib/freshness.ts.

import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import {
  datasetOpensArtifact,
  evaluateDataset,
  hasBreach,
  packArtifactReason,
  readRowExpiry,
  resolveStamp,
  resolveStoreStamp,
  stampNeedsArtifact,
} from "../lib/freshness.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = join(__dirname, "..");

// Stale rows that warn in the CLI but never fail the dedicated freshness gate.
// area_news is hand-refreshed editorial texture; a late cron must not block verify.
// google_places_content is a paid manual push whose copied fields stay shown
// under their own dates, so an overdue refresh is a visible mark, not a red build.
// late_food_evidence is not one of these: its exemption is temporary and lapses
// (TEMPORARY_ADVISORY_UNTIL below), so listing it here would make it permanent.
const ADVISORY_STALE_IDS = new Set(["area_news", "google_places_content"]);

// Temporary exemptions, each with the instant it lapses. Until then the dataset
// warns like an advisory row; from then on it fails the gate again, so an
// exemption cannot outlive the reason it was granted. Delete an entry in the
// commit that clears its finding. None is open today.
export const TEMPORARY_ADVISORY_UNTIL = Object.freeze({});

/** True when a stale finding for this dataset warns instead of failing the gate. */
export function isAdvisoryStale(id, now = new Date()) {
  if (ADVISORY_STALE_IDS.has(id)) return true;
  const until = TEMPORARY_ADVISORY_UNTIL[id];
  return until !== undefined && now.getTime() < Date.parse(until);
}

// Mirror of lib/storeBackend.ts isMissingTableSchema: same PostgREST/Postgres
// schema-miss signals, checked against a raw response/error body here instead
// of a Supabase client error object.
function looksLikeMissingTableSchema(text, table) {
  return new RegExp(
    `Could not find the table 'public\\.(${table})'|relation "public\\.(${table})" does not exist`,
    "i",
  ).test(text ?? "");
}

// WHERE EACH DURABLE FEED'S STAMP ACTUALLY LIVES.
//
// These feeds keep their stamp in the table they serve, and reading the wrong
// one is how a healthy feed reported stale: the weather cron writes
// weather_snapshots, while public/data/weather/latest.json is a read-only
// fallback on Vercel that can only ever age. A store-kind feed not listed here
// is unmeasurable, as in lib/freshnessStoreOverlay.ts and app/api/freshness.
const DURABLE_FEED_SOURCES = {
  whats_on: {
    table: "whats_on_listing_generations",
    column: "generated_at",
    // The OLDEST lane dates the combined feed: one stale lane is a stale feed.
    query: "select=generated_at&order=generated_at.asc&limit=1",
    migration: "0119",
  },
  weather: {
    table: "weather_snapshots",
    column: "generated_at",
    // One batch is one write, so the newest batch is the feed's observation.
    query: "select=generated_at&order=generated_at.desc&limit=1",
    migration: "0047",
  },
};

// Reads a store-kind feed's durable stamp with a raw PostgREST
// fetch, gated on the same two env vars lib/supabase.ts requires. Never
// throws - every outcome is one of the four StoreRead kinds.
async function readDurableFeedStamp(feedKey) {
  const source = DURABLE_FEED_SOURCES[feedKey];
  if (!source) return { kind: "unconfigured" };
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return { kind: "unconfigured" };

  const { table, column, query, migration } = source;
  const endpoint = `${url.replace(/\/+$/, "")}/rest/v1/${table}?${query}`;
  try {
    const response = await fetch(endpoint, {
      headers: { apikey: key, Authorization: `Bearer ${key}`, Accept: "application/json" },
    });
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      if (looksLikeMissingTableSchema(body, table)) {
        return {
          kind: "unreachable",
          error: `durable table missing (apply migration ${migration}): ${response.status} ${body}`.trim(),
        };
      }
      return { kind: "unreachable", error: `${response.status} ${response.statusText}: ${body}`.trim() };
    }
    const rows = await response.json();
    const observedAt =
      Array.isArray(rows) && rows.length > 0 ? rows[0]?.[column] : undefined;
    if (!observedAt) return { kind: "empty" };
    return { kind: "ok", observedAt };
  } catch (err) {
    return { kind: "unreachable", error: err instanceof Error ? err.message : String(err) };
  }
}

// Mirror of lib/freshnessArtifact.ts: report WHAT was found, not just the JSON.
function readArtifact(rootDir, relPath) {
  if (!relPath) return { kind: "absent" };
  const abs = join(rootDir, relPath);
  if (!existsSync(abs)) return { kind: "missing", path: relPath };
  try {
    return { kind: "ok", path: relPath, json: JSON.parse(readFileSync(abs, "utf8")) };
  } catch (err) {
    return { kind: "unreadable", path: relPath, error: err instanceof Error ? err.message : String(err) };
  }
}

export function loadRegistry(rootDir = DEFAULT_ROOT) {
  const path = join(rootDir, "data", "freshness_registry.json");
  return JSON.parse(readFileSync(path, "utf8"));
}

/**
 * Evaluate the whole registry against disk. Returns { results, breached }.
 * `now` and `rootDir` are injectable for tests.
 */
export async function evaluateFreshness({ now = new Date(), rootDir = DEFAULT_ROOT, registry } = {}) {
  const reg = registry ?? loadRegistry(rootDir);
  const results = await Promise.all(
    (reg.datasets ?? []).map(async (dataset) => {
      const spec = dataset.stamp ?? null;
      // Store-kind datasets have no committed artifact at all — their age comes
      // only from the durable store's real four-way read (unconfigured /
      // unreachable / empty / ok), via a raw PostgREST fetch.
      if (spec?.kind === "store") {
        const read = await readDurableFeedStamp(spec.feedKey);
        const { observedAt, reason } = resolveStoreStamp(spec, read);
        return evaluateDataset(dataset, observedAt, now, reason);
      }
      // Mirror of lib/freshnessArtifact.ts resolveDatasetStamp: only a field stamp
      // lives inside the artifact, so only a field stamp opens one — plus a
      // declared row pack, whose rows are the finding whatever dates it.
      const artifactRead = datasetOpensArtifact(dataset)
        ? readArtifact(rootDir, dataset.artifact)
        : { kind: "absent" };
      if (dataset.pack === true) {
        const packReason = packArtifactReason(artifactRead);
        if (packReason) return evaluateDataset(dataset, null, now, packReason);
      }
      const { observedAt, reason } = resolveStamp(
        spec,
        stampNeedsArtifact(spec) ? artifactRead : { kind: "absent" },
      );
      const rowExpiry =
        dataset.rowExpiry !== undefined && artifactRead.kind === "ok"
          ? readRowExpiry(dataset.rowExpiry, artifactRead.json, now)
          : undefined;
      return evaluateDataset(dataset, observedAt, now, reason, rowExpiry);
    }),
  );
  return { results, breached: hasBreach(results) };
}

export function freshnessGateFailed(results, { requireStore = false, now = new Date() } = {}) {
  const stale = results.filter((r) => r.status === "stale");
  const hardStale = stale.filter((r) => !isAdvisoryStale(r.id, now));
  const unknown = results.filter((r) => r.status === "unknown");
  const unmeasurableHere = unknown.filter((r) =>
    /unmeasurable without credentials/.test(r.detail ?? ""),
  );
  return (
    hardStale.length > 0 ||
    (requireStore ? unknown.length > 0 : unknown.length > unmeasurableHere.length)
  );
}

// Re-exported so validate-data can format identically.
export function formatFreshnessTable(results) {
  const rows = results.map((r) => ({
    status: r.status.toUpperCase(),
    id: r.id,
    age: r.ageHours === null ? "—" : `${r.ageHours}h`,
    budget: r.stalenessBudgetHours === null ? "—" : `${r.stalenessBudgetHours}h`,
    cadence: r.cadence,
  }));
  const widths = {
    status: Math.max(6, ...rows.map((r) => r.status.length)),
    id: Math.max(2, ...rows.map((r) => r.id.length)),
    age: Math.max(3, ...rows.map((r) => r.age.length)),
    budget: Math.max(6, ...rows.map((r) => r.budget.length)),
  };
  const pad = (s, w) => String(s).padEnd(w);
  const lines = rows.map(
    (r) => `  ${pad(r.status, widths.status)}  ${pad(r.id, widths.id)}  ${pad(r.age, widths.age)} / ${pad(r.budget, widths.budget)}  ${r.cadence}`,
  );
  return lines.join("\n");
}

async function main() {
  const artifactOnly = process.argv.includes("--artifacts-only");
  // A STORE THIS RUNTIME HAS NO CREDENTIALS FOR IS NOT A FINDING ABOUT THE
  // DATA. The tree runs keyless by design, so a local `npm run verify` cannot
  // reach the cron plane's tables; reporting that as a breach would make the
  // gate red on every developer machine and be switched off within a week,
  // which is how a gate stops being a gate. It is still never read as fresh:
  // the row prints under UNRESOLVED with its own reason either way. Pass
  // --require-store on a credentialed run (the production freshness gate) to
  // make an unmeasurable store fatal again.
  const requireStore = process.argv.includes("--require-store");
  const registry = loadRegistry(DEFAULT_ROOT);
  const selectedRegistry = artifactOnly
    ? {
        ...registry,
        datasets: (registry.datasets ?? []).filter((dataset) => dataset.stamp?.kind !== "store"),
      }
    : registry;
  const { results } = await evaluateFreshness({ registry: selectedRegistry });
  console.log("Freshness registry check (data/freshness_registry.json)\n");
  if (artifactOnly) console.log("Scope: candidate artifact-backed feeds. Production store feeds use their own gate.\n");
  console.log(formatFreshnessTable(results));
  const stale = results.filter((r) => r.status === "stale");
  const hardStale = stale.filter((r) => !isAdvisoryStale(r.id));
  const advisoryStale = stale.filter((r) => isAdvisoryStale(r.id));
  const unknown = results.filter((r) => r.status === "unknown");
  const unmeasured = results.filter((r) => r.status === "unmeasured");
  const retired = results.filter((r) => r.status === "retired");
  const unmeasurableHere = unknown.filter((r) => /unmeasurable without credentials/.test(r.detail ?? ""));
  const failed = freshnessGateFailed(results, { requireStore });
  console.log("");
  if (stale.length || unknown.length) {
    // Two findings, reported apart. Stale means the data is old; unresolved means
    // the age could not be measured and says nothing about the data itself.
    if (hardStale.length) {
      console.log("  STALE (over budget, or every row past its own expiry):");
      for (const r of hardStale) console.log(`    ✗ ${r.id}: ${r.detail}`);
    }
    if (advisoryStale.length) {
      console.log("  STALE (advisory only — does not fail this check):");
      for (const r of advisoryStale) {
        const until = TEMPORARY_ADVISORY_UNTIL[r.id];
        const lapse = until ? ` (temporary exemption; fails the gate again from ${until})` : "";
        console.log(`    ⚠ ${r.id}: ${r.detail}${lapse}`);
      }
    }
    if (unknown.length) {
      console.log("  UNRESOLVED (the age could not be determined):");
      for (const r of unknown) console.log(`    ? ${r.id}: ${r.detail}`);
    }
    printPartlyLapsed(results);
    printUnmeasured(unmeasured);
    printRetired(retired);
    if (failed) {
      console.log(
        `\nFRESHNESS CHECK FAILED: ${hardStale.length} stale, ${unknown.length} unresolved of ${results.length} datasets.`,
      );
      process.exit(1);
    }
    const qualifiers = [];
    if (advisoryStale.length) {
      qualifiers.push(`${advisoryStale.length} advisory stale dataset(s) (${advisoryStale.map((r) => r.id).join(", ")})`);
    }
    if (unmeasurableHere.length) {
      qualifiers.push(
        `${unmeasurableHere.length} store feed(s) this runtime cannot measure. ` +
          "They are NOT reported fresh. Run with --require-store where credentials exist",
      );
    }
    console.log(`\nFRESHNESS CHECK PASSED with ${qualifiers.join(" and ")}.`);
    return;
  }
  printPartlyLapsed(results);
  printUnmeasured(unmeasured);
  printRetired(retired);
  console.log(
    `FRESHNESS CHECK PASSED: ${results.length} datasets within budget (or live/untracked/snapshot), ` +
      `${unmeasured.length} unmeasured, ${retired.length} retired.`,
  );
}

/**
 * A row set that has PARTLY lapsed keeps its file's own status (captain ruling
 * 2026-10-17), so the table alone would show it fresh. The detail names the
 * count, and this prints it under its own heading. It fails nothing. A stale or
 * unresolved row already prints its detail above, so it is not repeated here.
 */
function printPartlyLapsed(results) {
  const lapsed = results.filter(
    (r) => r.status !== "stale" && r.status !== "unknown" && /rows past their own expiry/.test(r.detail ?? ""),
  );
  if (!lapsed.length) return;
  console.log("  ROWS PAST THEIR OWN EXPIRY (named only; the status stays the file's own):");
  for (const r of lapsed) console.log(`    · ${r.id}: ${r.detail}`);
  console.log("");
}

/**
 * A THIRD finding, printed apart from stale and unresolved and failing nothing.
 * A lane nothing observed owes no refresh; the point is that it may not read as
 * healthy while nobody has looked.
 */
function printUnmeasured(unmeasured) {
  if (!unmeasured.length) return;
  console.log("  UNMEASURED (served live; this spine holds no observation):");
  for (const r of unmeasured) console.log(`    · ${r.id}: ${r.detail}`);
  console.log("");
}

/**
 * A FOURTH finding, printed apart from all three above and failing nothing. A
 * closed lane has no producer, so it is neither late nor unmeasured: it is
 * shut, and the point of printing it is that a reader stops waiting for it.
 */
function printRetired(retired) {
  if (!retired.length) return;
  console.log("  RETIRED (closed lane; nothing in this tree can advance it):");
  for (const r of retired) console.log(`    – ${r.id}: ${r.cadence}`);
  console.log("");
}

// Run as a CLI only when invoked directly, not when imported by validate-data.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err) => {
    console.error("Freshness check crashed:", err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
