// Run the validator against temporary bundled data (E2 of docs/PRD_ALL_DRINKS.md).
import { describe, it, expect, afterAll, afterEach, beforeAll, vi } from "vitest";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  cpSync,
  linkSync,
  symlinkSync,
  rmSync,
  readFileSync,
  readdirSync,
  readlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { format } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join, resolve } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const SCRIPT = resolve(
  process.env.POSTCODE_VALIDATE_DATA_SCRIPT ??
    join(ROOT, "scripts", "validate-data.mjs"),
);
const POSTCODE_CONSISTENCY_MODULE = resolve(
  process.env.POSTCODE_CONSISTENCY_MODULE ??
    join(ROOT, "scripts", "lib", "postcodeCoordinateConsistency.mjs"),
);

const tempDirs: string[] = [];

// The 37 MB of bundled datasets the validator reads are the SAME bytes for every
// case; only the small drink_price_updates/ bodies and a handful of mutated files
// differ. So the copy happens ONCE (`beforeAll`) and each case gets a hard-linked
// tree over it, which costs inodes rather than megabytes. A case that mutates a
// file must break its link first, which is what `writeScratchFile` is for: writing
// through a hard link would edit the shared base and leak into every later case.
let baseScratchRoot = "";

// Build the pristine scratch copy of the repo's public/data/ (the real bundled
// datasets are needed too, since the script validates all of them in one run).
function buildBaseScratch(): string {
  // The detail index this copies is rebuilt from this tree before any worker
  // starts (__tests__/helpers/prepareVenueDetailIndex.ts).
  const scratchRoot = mkdtempSync(join(tmpdir(), "validate-data-base-"));
  const scratchScripts = join(scratchRoot, "scripts");
  const scratchData = join(scratchRoot, "public", "data");
  const scratchGeneratedData = join(scratchRoot, "data", "generated");
  const scratchFamousVenues = join(scratchRoot, "data", "famous_venues");
  const scratchLib = join(scratchRoot, "lib");
  mkdirSync(scratchScripts, { recursive: true });
  mkdirSync(join(scratchScripts, "lib"), { recursive: true });
  mkdirSync(scratchLib, { recursive: true });
  mkdirSync(scratchData, { recursive: true });
  mkdirSync(scratchGeneratedData, { recursive: true });
  mkdirSync(scratchFamousVenues, { recursive: true });
  // Copy the real script (unmodified) and the real bundled datasets it also
  // validates, so the run reflects production data validation end-to-end.
  cpSync(SCRIPT, join(scratchScripts, "validate-data.mjs"));
  for (const file of [
    "buildClock.mjs", "validateCuratedReviewedLookup.mjs", "priceDatasetValidation.mjs",
    "validateLateFoodEvidence.mjs", "coffeePilotRows.mjs", "coffeePilotArea.mjs",
    "slimShards.mjs", "ukBaseOverview.mjs",
  ]) {
    cpSync(join(ROOT, "scripts", "lib", file), join(scratchScripts, "lib", file));
  }
  // The shard plan stamps its payloads with the revision rule the whole build
  // shares, so the scratch copy needs that leaf or it dies at module resolution.
  cpSync(
    join(ROOT, "lib", "dataRevision.mjs"),
    join(scratchLib, "dataRevision.mjs"),
  );
  if (existsSync(POSTCODE_CONSISTENCY_MODULE)) {
    cpSync(
      POSTCODE_CONSISTENCY_MODULE,
      join(scratchScripts, "lib", "postcodeCoordinateConsistency.mjs"),
    );
    // postcodeCoordinateConsistency imports the shared geo primitives. Keep
    // the scratch copy executable when that dependency is present in the real
    // validator tree.
    cpSync(
      join(ROOT, "scripts", "lib", "geo.mjs"),
      join(scratchScripts, "lib", "geo.mjs"),
    );
    cpSync(
      join(ROOT, "lib", "greatCircle.mjs"),
      join(scratchLib, "greatCircle.mjs"),
    );
  }
  cpSync(
    join(ROOT, "lib", "nightOutPlaceSourceUrl.mjs"),
    join(scratchLib, "nightOutPlaceSourceUrl.mjs"),
  );
  cpSync(
    join(ROOT, "lib", "nightOutPlaceContract.mjs"),
    join(scratchLib, "nightOutPlaceContract.mjs"),
  );
  // What's-On files share one row-shape predicate with the app. The validator
  // imports it, so scratch runs must carry the same module and the shared
  // URL leaf it imports.
  cpSync(
    join(ROOT, "lib", "whatsOnRowShape.mjs"),
    join(scratchLib, "whatsOnRowShape.mjs"),
  );
  cpSync(join(ROOT, "lib", "httpUrl.mjs"), join(scratchLib, "httpUrl.mjs"));
  for (const file of ["slimListingPrices.mjs", "comparablePint.mjs", "drinkMeasureText.mjs", "nonDrinkMenuItem.mjs", "priceReadDay.mjs", "legacyPriceEvidence.mjs", "ukBaseListedPrice.mjs"]) {
    cpSync(join(ROOT, "lib", file), join(scratchLib, file));
  }
  cpSync(join(ROOT, "lib", "legacyOsmVenueKind.mjs"), join(scratchLib, "legacyOsmVenueKind.mjs"));
  // A shipped curated name and point are checked against the rules the slim build applies.
  for (const file of ["curatedVenueName.mjs", "nonPublicVenueName.mjs", "venueOperatorSuffix.mjs", "verifiedVenuePoint.mjs"]) {
    cpSync(join(ROOT, "lib", file), join(scratchLib, file));
  }
  // The UK place index is checked against the same name rule the chooser and
  // the builder share, which the script imports rather than restates.
  cpSync(
    join(ROOT, "lib", "ukPlaceName.mjs"),
    join(scratchLib, "ukPlaceName.mjs"),
  );
  // The historic index publishes through three gates the validator imports
  // rather than restates: what internal language is, what a stated borough
  // contradicts, and what a heritage date is a date OF. The place gate reads
  // the 33 canonical borough names from its own leaf module, so the scratch run
  // needs that too.
  cpSync(
    join(ROOT, "lib", "heritageLanguageGate.mjs"),
    join(scratchLib, "heritageLanguageGate.mjs"),
  );
  cpSync(
    join(ROOT, "lib", "heritagePlaceConflict.mjs"),
    join(scratchLib, "heritagePlaceConflict.mjs"),
  );
  cpSync(
    join(ROOT, "lib", "londonBoroughNames.mjs"),
    join(scratchLib, "londonBoroughNames.mjs"),
  );
  cpSync(
    join(ROOT, "lib", "heritageDate.mjs"),
    join(scratchLib, "heritageDate.mjs"),
  );
  // Which city packs ship, and the one box each is cut to and rendered inside.
  // Both are read rather than restated, so the scratch run needs them.
  cpSync(
    join(ROOT, "lib", "cityVenuePacks.mjs"),
    join(scratchLib, "cityVenuePacks.mjs"),
  );
  cpSync(join(ROOT, "lib", "cityBounds.mjs"), join(scratchLib, "cityBounds.mjs"));
  cpSync(
    join(ROOT, "lib", "priceRowEligibility.mjs"),
    join(scratchLib, "priceRowEligibility.mjs"),
  );
  // The priced-index exclusion guard (#1463) is its own leaf module plus one
  // hand-curated data file, which the script imports/reads rather than
  // restates.
  cpSync(
    join(ROOT, "scripts", "lib", "pricedIndexExclusions.mjs"),
    join(scratchScripts, "lib", "pricedIndexExclusions.mjs"),
  );
  cpSync(
    join(ROOT, "scripts", "lib", "currentFamousVenue.mjs"),
    join(scratchScripts, "lib", "currentFamousVenue.mjs"),
  );
  cpSync(
    join(ROOT, "data", "priced_index_excluded_venues.json"),
    join(scratchRoot, "data", "priced_index_excluded_venues.json"),
  );
  // The UK overview leaves out a closed pub's pint, so its check reads both closure lists.
  for (const file of ["venue_kind_corrections.json", "confirmed_pub_closures.json", "places_verification/closed_pubs.json"]) {
    cpSync(join(ROOT, "data", file), join(scratchRoot, "data", file));
  }
  for (const f of [
    "london_pois.json",
    "london_localities.json",
    "tfl_lines.json",
    "pint_prices_app_dataset.json",
    "pubmaxxing_seed_snapshot.json",
    "pint_index_snapshot.json",
    "late_food_evidence.json",
    "venue_id_aliases.json",
  ]) {
    cpSync(join(ROOT, "public", "data", f), join(scratchData, f));
  }
  // The slim monolith + every shard the build emits (manifest, core, and one
  // per hollow outer borough) — validateSlimShards recomputes and checks them.
  for (const f of readdirSync(join(ROOT, "public", "data"))) {
    if (f.startsWith("venues_slim") && f.endsWith(".json")) {
      cpSync(join(ROOT, "public", "data", f), join(scratchData, f));
    }
  }
  // UK base rows can name curated owners from any supported city. Mirror the
  // city slim indexes so owner validation sees the same inputs as production.
  cpSync(join(ROOT, "public", "data", "cities"), join(scratchData, "cities"), {
    recursive: true,
  });
  cpSync(join(ROOT, "public", "data", "uk_prices"), join(scratchData, "uk_prices"), {
    recursive: true,
  });
  // The UK base layer ships as a directory of per-cell shards + a manifest;
  // validateUkBaseShards reads every one of them, so the scratch needs the
  // whole directory rather than a named file list.
  cpSync(join(ROOT, "public", "data", "uk_base"), join(scratchData, "uk_base"), {
    recursive: true,
  });
  mkdirSync(join(scratchData, "night_signals"), { recursive: true });
  cpSync(
    join(ROOT, "public", "data", "night_signals", "latest.json"),
    join(scratchData, "night_signals", "latest.json"),
  );
  const scratchOsmDir = join(scratchRoot, "data", "osm", "uk");
  mkdirSync(scratchOsmDir, { recursive: true });
  cpSync(
    join(ROOT, "data", "osm", "uk", "uk_osm_pubs.json"),
    join(scratchOsmDir, "uk_osm_pubs.json"),
  );
  for (const file of [
    "pint_prices_canonical_enriched.csv",
    "borough_embedded_pint_prices.csv",
    "pub_page_pint_prices.csv",
    "pint_prices_app_dataset.csv",
    "pint_price_rereads.jsonl",
    "postcode_coordinate_exceptions.json",
    "postcode_coordinate_quarantine.json",
    "postcode_coordinate_corrections.json",
    "postcode_coordinate_build_report.json",
  ]) {
    cpSync(
      join(ROOT, "data", file),
      join(scratchRoot, "data", file),
    );
  }
  for (const file of ["bars.json", "late_food.json", "restaurants.json"]) {
    cpSync(
      join(ROOT, "data", "famous_venues", file),
      join(scratchFamousVenues, file),
    );
  }
  mkdirSync(join(scratchData, "weather"), { recursive: true });
  cpSync(
    join(ROOT, "public", "data", "weather", "latest.json"),
    join(scratchData, "weather", "latest.json"),
  );
  for (const f of ["venue_detail_index.json", "venue_details.jsonl"]) {
    cpSync(join(ROOT, "data", "generated", f), join(scratchGeneratedData, f));
  }
  mkdirSync(join(scratchData, "drink_price_updates"), { recursive: true });
  // The pin pint rule is TypeScript (lib/beerPintServing.ts), which the script
  // loads through tsx and the repo's path aliases, so link the rest of lib in.
  symlinkSync(join(ROOT, "tsconfig.json"), join(scratchRoot, "tsconfig.json"));
  symlinkSync(join(ROOT, "node_modules"), join(scratchRoot, "node_modules"));
  for (const entry of readdirSync(join(ROOT, "lib"))) {
    if (!existsSync(join(scratchLib, entry))) symlinkSync(join(ROOT, "lib", entry), join(scratchLib, entry));
  }
  return scratchRoot;
}

/** Directories no case ever writes inside, symlinked whole rather than walked. */
const SHARED_SCRATCH_DIRECTORIES = new Set(["cities", "uk_base", "uk_prices"]);

/** Recreate `from` under `to` as directories plus hard links to the same bytes. */
function linkTree(from: string, to: string): void {
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const source = join(from, entry.name);
    const target = join(to, entry.name);
    if (entry.isSymbolicLink()) symlinkSync(readlinkSync(source), target);
    else if (entry.isDirectory()) {
      if (SHARED_SCRATCH_DIRECTORIES.has(entry.name)) symlinkSync(source, target);
      else linkTree(source, target);
    } else linkSync(source, target);
  }
}

/**
 * A per-case scratch tree: the base datasets hard-linked in, plus exactly the
 * given drink_price_updates/ bodies.
 */
function setupScratch(files: Record<string, unknown>): string {
  const scratchRoot = mkdtempSync(join(tmpdir(), "validate-data-test-"));
  tempDirs.push(scratchRoot);
  linkTree(baseScratchRoot, scratchRoot);
  const drinkDir = join(scratchRoot, "public", "data", "drink_price_updates");
  mkdirSync(drinkDir, { recursive: true });
  for (const [name, body] of Object.entries(files)) {
    writeFileSync(join(drinkDir, name), JSON.stringify(body), "utf8");
  }
  return join(scratchRoot, "scripts");
}

/**
 * Replace a file in a case's scratch tree. The hard link is removed first, so the
 * write lands on a new inode and the shared base is untouched.
 */
function writeScratchFile(
  path: string,
  body: string,
  encoding: BufferEncoding = "utf8",
): void {
  rmSync(path, { force: true });
  writeFileSync(path, body, encoding);
}

type DatasetResult = { id: string; ok: boolean; required: boolean };

/**
 * Runs only the named dataset checks of the scratch copy, in this process. Each
 * scratch tree is a new module path, so its module reads that tree's data. The
 * spawned smoke cases below keep the full run, its exit code and its summary.
 */
async function validateInProcess(
  scriptsDir: string,
  ids?: string[],
): Promise<{ ok: boolean; stdout: string }> {
  const lines: string[] = [];
  const log = vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
    lines.push(format(...args));
  });
  try {
    const script = (await import(pathToFileURL(join(scriptsDir, "validate-data.mjs")).href)) as {
      validateDatasets: (ids?: string[]) => DatasetResult[];
    };
    const results = script.validateDatasets(ids);
    if (ids) expect(results.map((result) => result.id)).toEqual(ids);
    return { ok: results.every((result) => result.ok || !result.required), stdout: lines.join("\n") };
  } finally {
    log.mockRestore();
  }
}

function runValidate(
  scriptsDir: string,
  env: Partial<NodeJS.ProcessEnv> = {},
): { code: number; stdout: string } {
  try {
    const stdout = execFileSync("node", ["validate-data.mjs"], {
      cwd: scriptsDir,
      encoding: "utf8",
      env: { ...process.env, ...env },
    });
    return { code: 0, stdout };
  } catch (err) {
    const e = err as { status: number; stdout: string };
    return { code: e.status, stdout: e.stdout };
  }
}

function injectLincolnArmsContradiction(scriptsDir: string) {
  const datasetPath = join(
    scriptsDir,
    "..",
    "public",
    "data",
    "pint_prices_app_dataset.json",
  );
  const rows = JSON.parse(readFileSync(datasetPath, "utf8"));
  rows[0] = {
    ...rows[0],
    pub_name: "The Lincoln Arms",
    address: "EN1 1QT",
    latitude: 51.5332,
    longitude: -0.1222,
  };
  writeScratchFile(datasetPath, JSON.stringify(rows), "utf8");
  return rows[0] as {
    app_price_id: string;
    pub_name: string;
    address: string;
    latitude: number;
    longitude: number;
  };
}

function injectReassignedLincolnQuarantineLeak(scriptsDir: string) {
  const registry = JSON.parse(
    readFileSync(
      join(
        scriptsDir,
        "..",
        "data",
        "postcode_coordinate_quarantine.json",
      ),
      "utf8",
    ),
  );
  const lincoln = registry.rows.find(
    (entry: { appPriceId: string }) =>
      entry.appPriceId === "app_price_000339",
  );
  const datasetPath = join(
    scriptsDir,
    "..",
    "public",
    "data",
    "pint_prices_app_dataset.json",
  );
  const rows = JSON.parse(readFileSync(datasetPath, "utf8"));
  rows.push({
    ...rows[0],
    app_price_id: "app_price_reassigned",
    pub_name: lincoln.pubName,
    address: `155 Percival Road, Enfield ${lincoln.postcode}, UK`,
    latitude: lincoln.latitude + 0.00000005,
    longitude: lincoln.longitude - 0.00000005,
  });
  writeScratchFile(datasetPath, JSON.stringify(rows), "utf8");
}

beforeAll(() => {
  baseScratchRoot = buildBaseScratch();
}, 300_000);

afterAll(() => {
  // Cases run concurrently, so each one's scratch tree is torn down at the END of
  // the file rather than after each case: an afterEach purge would delete a tree a
  // sibling case is still validating. A tree is hard links plus the few files a
  // case rewrote, so 36 of them cost inodes, not 36 copies of the datasets.
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
  if (baseScratchRoot) rmSync(baseScratchRoot, { recursive: true, force: true });
});

const GOOD_ROW = {
  venueKey: "the test arms|1 test street|51.50000|-0.10000",
  drinkName: "Doom Bar",
  category: "beer",
  priceGbp: 5.29,
  source: {
    label: "J D Wetherspoon — official site",
    url: "https://www.jdwetherspoon.com/pubs/all-pubs/the-test-arms",
    licence: "All rights reserved — first-party publisher, attributed use only.",
  },
  observedAt: "2020-01-01T00:00:00.000Z",
};

const DRINK_UPDATES = ["drink_price_updates"];
const PINT_DATASET = ["pint_prices_app_dataset"];

function drinkUpdate(row: unknown) {
  return { version: 1, generatedAt: "2020-01-01T00:00:00.000Z", updates: [row] };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("validate-data.mjs full run", () => {
  it("passes a clean scratch tree with no drink_price_updates files present", () => {
    const scriptsDir = setupScratch({});
    const { code, stdout } = runValidate(scriptsDir);
    expect(code).toBe(0);
    expect(stdout).toContain("SKIP public/data/drink_price_updates/: no .json files present");
    expect(stdout).toContain("PASS public/data/venues_slim.json");
    expect(stdout).toContain("PASS data/generated/venue_details.jsonl");
    expect(stdout).toContain("DATA VALIDATION PASSED");
  });

  it("still catches a genuine defect in a later-validated artifact when the heritage seed is also missing, rather than truncating the run", async () => {
    // cursorreview.md F14: the missing optional heritage seed must degrade
    // only its own famous_venues_seed check, never skip or shadow validation
    // of any other artifact. pubmaxxing_seed_snapshot.json runs late in
    // DATASET_RUNS, so a defect there is the strongest proof the run did not
    // stop early: every dataset between the missing heritage seed and this
    // one still had to execute for its own FAIL line to appear too.
    const scriptsDir = setupScratch({});
    rmSync(join(scriptsDir, "..", "data", "famous_venues"), { recursive: true, force: true });
    const snapshotPath = join(scriptsDir, "..", "public", "data", "pubmaxxing_seed_snapshot.json");
    const snapshot = JSON.parse(readFileSync(snapshotPath, "utf8"));
    snapshot.pubs[0] = { ...snapshot.pubs[0], pubId: "" };
    writeScratchFile(snapshotPath, JSON.stringify(snapshot), "utf8");

    const { ok, stdout } = await validateInProcess(scriptsDir);

    expect(ok).toBe(false);
    expect(stdout).toContain("WARN famous_venues_seed:");
    expect(stdout).toContain("PASS public/data/venues_slim.json");
    expect(stdout).toContain("PASS data/generated/venue_details.jsonl");
    expect(stdout).toContain("FAIL public/data/pubmaxxing_seed_snapshot.json:");
    expect(stdout).toContain("pub 0: missing pubId");
    expect(stdout).not.toMatch(/^\s+at .+/m);
  });
});

describe("validate-data.mjs drink-price-update extension", () => {
  it("passes a well-formed drink-price-update file", async () => {
    const scriptsDir = setupScratch({ "prices_20200101.json": drinkUpdate(GOOD_ROW) });
    const { ok, stdout } = await validateInProcess(scriptsDir, DRINK_UPDATES);
    expect(ok).toBe(true);
    expect(stdout).toContain("PASS public/data/drink_price_updates/prices_20200101.json: 1 rows, 0 error(s)");
  });

  it.each([
    ["a row is missing a permissible source", { ...GOOD_ROW, source: undefined }, "missing source"],
    ["the source is missing a licence", { ...GOOD_ROW, source: { label: "X", url: "https://example.com" } }, "missing/empty source.licence"],
    // Never present stale-or-fake as live.
    ["observedAt is in the future", { ...GOOD_ROW, observedAt: "2099-01-01T00:00:00.000Z" }, "is in the future"],
    ["the source URL is not http(s)", { ...GOOD_ROW, source: { ...GOOD_ROW.source, url: "ftp://example.com" } }, "is not an absolute http(s) URL"],
    ["the price is negative", { ...GOOD_ROW, priceGbp: -1 }, "priceGbp must be a finite number"],
    // tea is not a DrinkCategory; coffee is in the closed taxonomy.
    ["the category is outside the closed drinks taxonomy", { ...GOOD_ROW, category: "tea" }, 'invalid category "tea"'],
  ])("FAILS when %s", async (_label, row, message) => {
    const scriptsDir = setupScratch({ "prices_bad.json": drinkUpdate(row) });
    const { ok, stdout } = await validateInProcess(scriptsDir, DRINK_UPDATES);
    expect(ok).toBe(false);
    expect(stdout).toContain("FAIL public/data/drink_price_updates/prices_bad.json");
    expect(stdout).toContain(message);
  });
});

describe("validate-data.mjs slim venue index validation", () => {
  it("checks current listed prices independently of the famous venue snapshot date", async () => {
    const scriptsDir = setupScratch({});
    const slimPath = join(scriptsDir, "..", "public", "data", "venues_slim.json");
    const payload = JSON.parse(readFileSync(slimPath, "utf8"));
    const listed = payload.rows.find((row: { bundlePint?: boolean; cheapestPrice: number }) =>
      row.bundlePint && row.cheapestPrice > 0,
    );
    expect(listed).toBeDefined();
    const valid = await validateInProcess(scriptsDir, ["venues_slim"]);
    expect(valid.ok, valid.stdout).toBe(true);
    listed.cheapestPrice += 0.5;
    writeScratchFile(slimPath, JSON.stringify(payload), "utf8");
    const invalid = await validateInProcess(scriptsDir, ["venues_slim"]);
    expect(invalid.ok).toBe(false);
    expect(invalid.stdout).toContain(`(${listed.id}): cheapestPrice`);
  });

  it("FAILS when the slim index does not match the full dataset ids", async () => {
    const scriptsDir = setupScratch({});
    const slimPath = join(scriptsDir, "..", "public", "data", "venues_slim.json");
    const payload = JSON.parse(readFileSync(slimPath, "utf8")) as {
      revision: string;
      rows: Array<Record<string, unknown>>;
    };
    payload.rows[0] = { ...payload.rows[0], id: "venue-not-real" };
    writeScratchFile(slimPath, JSON.stringify(payload), "utf8");
    const { ok, stdout } = await validateInProcess(scriptsDir, ["venues_slim"]);
    expect(ok).toBe(false);
    expect(stdout).toContain("FAIL public/data/venues_slim.json");
    expect(stdout).toContain("id is not present in rebuilt full-dataset index");
  });

  it("FAILS when a shard row keeps its id but changes content", async () => {
    const scriptsDir = setupScratch({});
    const manifestPath = join(scriptsDir, "..", "public", "data", "venues_slim.manifest.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
      shards: Array<{ core: boolean; url: string }>;
    };
    const shard = manifest.shards.find((entry) => !entry.core);
    if (!shard) throw new Error("fixture has no spatial shard");
    const shardPath = join(scriptsDir, "..", "public", "data", shard.url.replace(/^\/data\//, ""));
    const payload = JSON.parse(readFileSync(shardPath, "utf8")) as {
      revision: string;
      rows: Array<Record<string, unknown>>;
    };
    payload.rows[0] = { ...payload.rows[0], name: "Wrong Arms" };
    writeScratchFile(shardPath, JSON.stringify(payload), "utf8");

    const { ok, stdout } = await validateInProcess(scriptsDir, ["venues_slim_shards"]);

    expect(ok).toBe(false);
    expect(stdout).toContain("differs from monolith");
  });
});

describe("validate-data.mjs superseded price markers", () => {
  it.each([
    ["an empty object", {}, "price_superseded.reason must be one of operator_change"],
    ["an empty string", "", "price_superseded must be an object"],
    [
      "missing the day a source states",
      {
        reason: "operator_change",
        operator: "J D Wetherspoon",
        left_on: null,
        evidence: "The chain's directory no longer names the pub.",
        evidence_urls: ["https://example.com/directory"],
        recorded_on: "2026-09-14",
      },
      "price_superseded.left_on must be the YYYY-MM-DD day a source states the operator left",
    ],
  ])("FAILS the pint dataset on a marker that is %s", async (_label, marker, message) => {
    const scriptsDir = setupScratch({});
    const datasetPath = join(scriptsDir, "..", "public", "data", "pint_prices_app_dataset.json");
    const rows = JSON.parse(readFileSync(datasetPath, "utf8")) as Array<Record<string, unknown>>;
    rows[0] = { ...rows[0], price_superseded: marker };
    writeScratchFile(datasetPath, JSON.stringify(rows), "utf8");

    const { ok, stdout } = await validateInProcess(scriptsDir, PINT_DATASET);

    expect(ok).toBe(false);
    expect(stdout).toContain("FAIL public/data/pint_prices_app_dataset.json");
    expect(stdout).toContain(`row 0 (${String(rows[0].pub_name)}): ${message}`);
  });
});

describe("validate-data.mjs postcode-coordinate validation", () => {
  it("FAILS loudly on the exact Lincoln Arms Enfield and King's Cross contradiction", async () => {
    const scriptsDir = setupScratch({});
    injectLincolnArmsContradiction(scriptsDir);

    const { ok, stdout } = await validateInProcess(scriptsDir, PINT_DATASET);

    expect(ok).toBe(false);
    expect(stdout).toContain("postcode-coordinate contradiction");
    expect(stdout).toContain("The Lincoln Arms");
    expect(stdout).toContain("EN1");
    expect(stdout).toContain("12.91 km exceeds 5 km");
  });

  it("FAILS when a quarantined identity leaks under a reassigned id and expanded address", async () => {
    const scriptsDir = setupScratch({});
    injectReassignedLincolnQuarantineLeak(scriptsDir);

    const { ok, stdout } = await validateInProcess(scriptsDir, PINT_DATASET);

    expect(ok).toBe(false);
    expect(stdout).toContain("app_price_000339 (The Lincoln Arms) reached the product dataset");
  });
});

describe("validate-data.mjs artifact resilience (required vs optional)", () => {
  it("degrades to a named WARN when the postcode-coordinate build-decision registries are missing, rather than crashing", async () => {
    const scriptsDir = setupScratch({});
    // Originally reproduced crash: an uncaught ENOENT reading these files
    // during the rebuild-and-diff cross-check took the whole process down
    // instead of failing (or degrading) gracefully.
    rmSync(join(scriptsDir, "..", "data", "postcode_coordinate_quarantine.json"));
    rmSync(join(scriptsDir, "..", "data", "postcode_coordinate_corrections.json"));
    rmSync(join(scriptsDir, "..", "data", "postcode_coordinate_build_report.json"));

    const { ok, stdout } = await validateInProcess(scriptsDir, PINT_DATASET);

    expect(ok).toBe(true);
    expect(stdout).toContain("WARN postcode_coordinate_build_decisions:");
    expect(stdout).toContain("degrading, not failing the build");
  });
});

describe("validate-data.mjs venue detail row validation", () => {
  it("FAILS when a detail row id does not match its grouped price rows", async () => {
    const scriptsDir = setupScratch({});
    writeScratchFile(
      join(scriptsDir, "..", "data", "generated", "venue_detail_index.json"),
      JSON.stringify({
        version: 1,
        detailsFile: "venue_details.jsonl",
        count: 1,
        venues: {
          "venue-not-real": {
            offset: 0,
            length: Buffer.byteLength(`${JSON.stringify({ id: "venue-not-real", rows: [] })}\n`),
            rowCount: 1,
          },
        },
      }),
      "utf8",
    );
    writeScratchFile(
      join(scriptsDir, "..", "data", "generated", "venue_details.jsonl"),
      `${JSON.stringify({ id: "venue-not-real", rows: [] })}\n`,
      "utf8",
    );
    const { ok, stdout } = await validateInProcess(scriptsDir, ["venue_details"]);
    expect(ok).toBe(false);
    expect(stdout).toContain("FAIL data/generated/venue_details.jsonl");
    expect(stdout).toContain("id is not present in rebuilt full-dataset index");
  });
});
