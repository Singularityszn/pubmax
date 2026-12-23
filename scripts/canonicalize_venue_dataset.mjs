// Canonicalize duplicate venue identities in the bundled price dataset (D1).
//
// Writes public/data/pint_prices_app_dataset.json and
// public/data/venue_id_aliases.json. scripts/lib/venueCanonicalization.mjs owns
// the merge policy, location corrections and preservation of former IDs.
//
// Runs as part of the reproducible pipeline (the last step of export:data and the first of build:slim),
// so it heals both this committed artifact AND any regeneration from the CSV.
// Idempotent: a run against an already-canonical dataset finds no duplicates
// and leaves both files untouched (aliases are merged cumulatively, never
// clobbered, so a dedup already applied is never forgotten).
//
// Run manually:  node scripts/canonicalize_venue_dataset.mjs
// Judged pass (requires TYPESAFE_API_KEY):
//   node --import tsx scripts/canonicalize_venue_dataset.mjs --judged

import { readFile, writeFile, rename } from "node:fs/promises";
import path, { dirname } from "node:path";
import { fileURLToPath } from "node:url";

import {
  buildVenueGroupList,
  canonicalizeDataset,
  mergeAliasMaps,
  UK_BASE_SUCCESSORS,
  VERIFIED_FAMOUS_VENUE_ALIASES,
} from "./lib/venueCanonicalization.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DATASET_PATH = path.join(ROOT, "public", "data", "pint_prices_app_dataset.json");
const ALIASES_PATH = path.join(ROOT, "public", "data", "venue_id_aliases.json");

// Reads a JSON file, falling back only when it doesn't exist (ENOENT) — a
// fresh checkout before this file has ever been generated. Malformed JSON,
// permission errors, and other I/O failures are rethrown: silently treating
// them as "no aliases" risks rebuilding the alias document without the
// historical mappings it already held, and a rerun can't recover them once
// the (already-canonical) dataset no longer surfaces those duplicate
// clusters.
async function readJsonOr(pathname, fallback) {
  let text;
  try {
    text = await readFile(pathname, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") return fallback;
    throw error;
  }
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`Expected a JSON object in ${pathname}, got ${JSON.stringify(parsed)}`);
  }
  return parsed;
}

async function main() {
  const rows = JSON.parse(await readFile(DATASET_PATH, "utf8"));
  if (!Array.isArray(rows)) {
    throw new Error(`Expected an array in ${DATASET_PATH}, got ${typeof rows}`);
  }

  const judged = process.argv.includes("--judged");
  let canonicalizeOptions = {};
  if (judged) {
    const { typesafeConfigured, requiresTypesafeKeyMessage, SAME_PUB_CANDIDATE_MAX_METRES } =
      await import("../lib/samePubIdentity.ts");
    const { buildJudgedSamePubMatch, writeSamePubReviewFile } = await import(
      "./lib/samePubJudgedCanonicalize.ts"
    );
    if (!typesafeConfigured()) {
      console.error(requiresTypesafeKeyMessage());
      process.exit(1);
    }
    const groupList = buildVenueGroupList(rows);
    const { samePubMatch, review } = await buildJudgedSamePubMatch(groupList);
    const reviewPath = await writeSamePubReviewFile(review, ROOT);
    console.log(
      `canonicalize: judged same-pub pass wrote ${review.length} review-band pair(s) to ${reviewPath}`,
    );
    canonicalizeOptions = {
      samePubMatch,
      fuzzyMergeMeters: SAME_PUB_CANDIDATE_MAX_METRES,
    };
  }

  const { rows: newRows, aliases, clusters, stats } = canonicalizeDataset(rows, canonicalizeOptions);

  // Cumulative alias map: never forget a dedup that was applied on an earlier
  // (full-dataset) run just because this run sees an already-canonical file.
  // See mergeAliasMaps in lib/venueCanonicalization.mjs for the rebase +
  // cycle-drop logic (unit-tested there).
  const prev = await readJsonOr(ALIASES_PATH, { aliases: {} });
  const mergedAliases = mergeAliasMaps(prev.aliases, { ...aliases, ...VERIFIED_FAMOUS_VENUE_ALIASES, ...UK_BASE_SUCCESSORS });

  const aliasDoc = {
    version: 1,
    generatedBy: "scripts/canonicalize_venue_dataset.mjs",
    note:
      "Each former venue ID maps to its canonical venue ID. A duplicate merge collapses records of the same physical pub across dataset lineages into one venue. An address correction uses a verified sourced address that changes a venue's identity hash, so the old ID maps to the new ID. A stored reference to a former ID resolves to its canonical ID through lib/venueAliases.ts. No ID is ever deleted silently.",
    aliasCount: Object.keys(mergedAliases).length,
    aliases: mergedAliases,
    clusters: clusters.length > 0 ? clusters : prev.clusters ?? [],
  };

  const nextAliasText = `${JSON.stringify(aliasDoc, null, 2)}\n`;
  const prevAliasText = await readFile(ALIASES_PATH, "utf8").catch((error) => {
    if (error?.code === "ENOENT") return "";
    throw error;
  });

  // Publish failure-safe: the dataset becoming canonical (duplicates merged)
  // and the alias file recording where those merged ids now resolve are one
  // logical unit — if only the dataset lands, a reference to a merged id can
  // never be resolved again (a rerun sees zero duplicate clusters and won't
  // regenerate the mapping). Stage both writes to temp files first, so a
  // mid-write crash never leaves a half-written JSON file on disk, then
  // commit via atomic renames (same filesystem, so `rename` is atomic) —
  // alias file first, dataset second — so a crash between the two renames
  // leaves the alias mapping already in place for the pending dataset flip,
  // never the reverse.
  const writeAtomic = async (targetPath, contents) => {
    const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
    await writeFile(tmpPath, contents);
    await rename(tmpPath, targetPath);
  };

  const aliasesChanged = nextAliasText !== prevAliasText;
  if (aliasesChanged) {
    await writeAtomic(ALIASES_PATH, nextAliasText);
  }
  // A location correction changes identity without creating a duplicate cluster.
  const datasetChanged = Object.keys(aliases).length > 0 || stats.borrowedWebsitesCleared > 0
    || stats.obsoleteDescriptionsCleared > 0;
  if (datasetChanged) {
    await writeAtomic(DATASET_PATH, `${JSON.stringify(newRows)}\n`);
  }

  console.log(
    `canonicalize: ${stats.venueIdentitiesBefore} -> ${stats.venueIdentitiesAfter} venue identities ` +
      `(${stats.duplicateClusters} duplicate clusters, ${stats.mergedRecords} merged records this run; ` +
      `${Object.keys(mergedAliases).length} total aliases)`,
  );
  if (stats.borrowedWebsitesCleared > 0) {
    console.log(`canonicalize: cleared ${stats.borrowedWebsitesCleared} borrowed website(s)`);
  }
  if (stats.obsoleteDescriptionsCleared) {
    console.log(`canonicalize: cleared ${stats.obsoleteDescriptionsCleared} obsolete description(s)`);
  }
  if (!datasetChanged) {
    console.log("canonicalize: dataset already canonical — dataset left unchanged");
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
