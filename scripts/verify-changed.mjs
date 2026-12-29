#!/usr/bin/env node
/**
 * Local verification and the related unit tests for protected pull requests.
 * Execution and isolation contract:
 * docs/rules/scripts-ci-gates-and-audits.md#the-no-mistakes-test-step-runs-change-scoped-checks-and-ci-runs-the-full-suite
 */
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { CITY_VENUE_PACKS } from "../lib/cityVenuePacks.mjs";
import { fileState } from "./lib/fileState.mjs";
import { measuredTime } from "./ci/vitestShardBalance.mjs";
import { POSTGRES_BACKED_SUITES } from "./rls/postgresSuites.mjs";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const SOURCE = /\.(?:[cm]?[jt]s|tsx|jsx)$/;
const LINTED = /\.(?:[cm]?[jt]s|tsx|jsx)$/;
const TYPESCRIPT = /\.(?:m?ts|tsx)$/;
// The root tsconfig excludes these trees (e2e has its own Playwright config),
// and its globs never enter a dot directory such as .agents/.
const NOT_TYPECHECKED = /^(?:e2e|skills|node_modules)\/|(?:^|\/)\./;
const TEST_FILE = /^__tests__\/.+\.test\.tsx?$/;

const DATA_INPUTS = [/^data\//, /^public\/data\//, /^scripts\/(?:pre)?validate-data\.mjs$/];
// Every input scripts/db/generate-database-types.mjs reads.
const DB_TYPES_INPUTS = [
  /^supabase\//,
  /^types\/database\.ts$/,
  /^scripts\/db\//,
  /^scripts\/rls\/session-fixture\.sql$/,
  /^scripts\/qa\/migration-apply-list\.mjs$/,
];
const E2E_SKIP_INPUTS = [/^e2e\//, /^scripts\/assert-no-conditional-e2e-skips\.mjs$/];
// The wait gate reads the spec tree and the Playwright configs beside it.
const E2E_WAITS_INPUTS = [
  /^e2e\//,
  /^playwright.*\.config\.[cm]?[jt]s$/,
  /^scripts\/assert-e2e-waits\.mjs$/,
];

const matchesAny = (patterns, path) => patterns.some((pattern) => pattern.test(path));

/**
 * @typedef {{ path: string, status: "A" | "M" | "D" }} ChangedFile
 */

// Whitespace or a comment, as in `import(/* webpackChunkName: "map" */ "./map")`.
const GAP = String.raw`(?:\s|/\*[\s\S]*?\*/)*`;
const MOCK_CALL = String.raw`\bvi\.(?:mock|doMock|unmock|doUnmock|importActual|importMock)\s*(?:<[^()]*(?:\([^()]*\)[^()]*)*>\s*)?\(`;
const SPECIFIER = new RegExp(
  String.raw`(?:\bfrom|\bimport\s*\(|\bimport|\brequire\s*\(|${MOCK_CALL})${GAP}["'\x60]([^"'\x60\n]+)["'\x60]`,
  "g",
);
// Erased before a test runs, so a type-only import never makes a test depend on a module.
const TYPE_ONLY_IMPORT =
  /\b(?:import|export)\s+type\s+(?:\{[^{}"';]*\}|\*(?:\s+as\s+[\w$]+)?|[\w$]+)\s*from\s*["'][^"']+["']/g;
const EXTENSIONS = ["", ".ts", ".tsx", ".mts", ".mjs", ".js", ".cjs", "/index.ts", "/index.tsx", "/index.mjs", "/index.js"];

/**
 * Direct importers of every tracked module: `@/` and relative specifiers,
 * static and dynamic imports, require and the vi.mock family. A bare package name is
 * not a tracked file and is dropped.
 * @param {string[]} files repo-relative tracked source files
 * @param {(path: string) => string} readText
 * @param {string[]} [resolverCandidates] additional targets, including deleted paths, resolved without reading them
 */
export function importGraphs(files, readText, resolverCandidates = []) {
  const tracked = new Set([...files, ...resolverCandidates]);
  // Every match counts: a module can exist as both .ts and .mjs, and TypeScript and Vite pick different ones.
  const resolveSpecifier = (from, request) => {
    const specifier = request.replace(/\?.*$/, "");
    let base;
    if (specifier.startsWith("@/")) base = specifier.slice(2);
    else if (specifier.startsWith(".")) base = posix.normalize(posix.join(posix.dirname(from), specifier));
    else return [];
    // `./x.js` written for a TypeScript source.
    const stem = base.replace(/\.m?js$/, "");
    return [
      ...EXTENSIONS.map((extension) => base + extension),
      ...(stem === base ? [] : [".ts", ".tsx", ".mts"].map((extension) => stem + extension)),
    ].filter((path) => tracked.has(path));
  };

  const importers = new Map();
  const runtimeImporters = new Map();
  const record = (graph, target, file) => {
    if (!graph.has(target)) graph.set(target, new Set());
    graph.get(target).add(file);
  };
  const scan = (file, text, graph, alsoRuntime = false) => {
    for (const [, specifier] of text.matchAll(SPECIFIER)) {
      for (const target of resolveSpecifier(file, specifier)) {
        if (target === file) continue;
        record(graph, target, file);
        if (alsoRuntime) record(runtimeImporters, target, file);
      }
    }
  };
  for (const file of files) {
    let text;
    try {
      text = readText(file);
    } catch {
      continue;
    }
    // Only a file with erased imports needs a second scan.
    const runtime = text.replace(TYPE_ONLY_IMPORT, "");
    scan(file, text, importers, text === runtime);
    if (text !== runtime) scan(file, runtime, runtimeImporters);
  }
  return { importers, runtimeImporters };
}

// A change that reaches one of these can alter every test: the config, and the setup files that it names.
const EVERY_TEST_INPUTS = [
  "vitest.config.mts",
  "vitest.setup.ts",
  "scripts/lib/buildOnce.ts",
  "__tests__/helpers/preparePlacesEnrichment.ts",
  "__tests__/helpers/prepareVenueDetailIndex.ts",
];

/**
 * Every test file that could reach these sources, or null when any test could.
 * Vitest makes the final choice from this list. It then reads the modules of these
 * tests only, not of every test. The list may hold too many tests, never too few:
 * `import.meta.glob` is the one import form it does not follow, and nothing here uses it.
 * @param {string[]} sources
 * @param {Map<string, Set<string>>} importers an importGraph without type-only imports
 * @returns {string[] | null}
 */
export function testCandidates(sources, importers) {
  // Vitest reruns a test when its snapshot changes.
  const reached = new Set(sources.map((path) => path.replace(/__snapshots__\/(.+)\.snap$/, "$1")));
  for (const path of reached) for (const importer of importers.get(path) ?? []) reached.add(importer);
  if (EVERY_TEST_INPUTS.some((path) => reached.has(path))) return null;
  return [...reached].filter((path) => TEST_FILE.test(path) && !POSTGRES_BACKED_SUITES.includes(path)).sort();
}

/**
 * @param {{
 *   changed: ChangedFile[],
 *   importers: Map<string, Set<string>>,
 *   testFiles: string[],
 *   readText: (path: string) => string,
 * }} input
 */
export function planChecks({ changed, importers, testFiles, readText }) {
  const present = changed.filter((file) => file.status !== "D").map((file) => file.path);
  const paths = changed.map((file) => file.path);
  const touches = (patterns) => paths.some((path) => matchesAny(patterns, path));
  const sorted = (values) => [...new Set(values)].sort();
  const postgres = new Set(POSTGRES_BACKED_SUITES);

  // A .d.mts sidecar and its .mjs are one module in two files, and importers
  // name the .mjs, so a changed declaration reaches the module's importers.
  const importersOf = (path) => [
    ...(importers.get(path) ?? []),
    ...(path.endsWith(".d.mts") ? (importers.get(path.replace(/\.d\.mts$/, ".mjs")) ?? []) : []),
  ];
  const deleted = new Set(paths.filter((path) => !present.includes(path)));
  // A deleted module has no file for vitest related to start from, so its importers stand in.
  const orphaned = [...deleted].flatMap(importersOf);
  const typecheck = [...present.flatMap((path) => [path, ...importersOf(path)]), ...orphaned].filter(
    (path) => TYPESCRIPT.test(path) && !NOT_TYPECHECKED.test(path),
  );

  // These checks walk both UI trees without importing their components.
  const uiFiles = paths.filter((path) => /^(?:app|components)\/.+\.tsx$/.test(path));
  const named = testFiles.filter((test) => {
    if (test === "__tests__/viewerSessionSeam.test.ts" && uiFiles.length) return true;
    if (test === "__tests__/linkPrefetchFence.test.ts" && uiFiles.some((path) => !path.endsWith(".test.tsx"))) {
      return true;
    }
    let text;
    try {
      text = readText(test);
    } catch {
      return false;
    }
    // Deleted paths too: a fence that reads a deleted doc must fail here.
    // A test that builds its path from parts names only the file.
    return paths.some((path) => path !== test && (text.includes(path) ||
      (/^(?:docs|data|public\/data)\/|\.md$/.test(path) && text.includes(posix.basename(path)))));
  });

  // Vitest treats package and runner config paths as requests to run every test.
  const related = present.flatMap((path) =>
    /(?:^|\/)(?:package\.json|(?:vitest|vite)\.config\.[^/]+)$/.test(path) ? importersOf(path) : [path],
  );

  // The price-band builder reads these packs with fs, outside Vitest's import graph.
  if (Object.values(CITY_VENUE_PACKS).some((pack) => pack.enabled && paths.includes(`public${pack.slimVenuesPath}`))) {
    related.push("scripts/build_price_bands.mjs");
  }

  return {
    lint: sorted(present.filter((path) => LINTED.test(path))),
    workflowLint: paths.some((path) => /^(?:\.github|scripts|lib)\//.test(path) || path === "package.json"),
    typecheck: sorted(typecheck),
    tests: sorted([...related, ...named, ...orphaned].filter((path) => !postgres.has(path) && !deleted.has(path))),
    validateData: touches(DATA_INPUTS),
    dbTypes: touches(DB_TYPES_INPUTS),
    e2eSkips: touches(E2E_SKIP_INPUTS),
    e2eWaits: touches(E2E_WAITS_INPUTS),
  };
}

const TSCONFIG_DIR = "node_modules/.cache/verify-changed";

// Below this much measured test time a second runner costs more than it saves.
const ONE_RUNNER_MS = 60_000;

/** Whether the pull request's related tests are worth splitting over the related test runners. */
function splitsOverRunners(candidates) {
  if (!candidates) return true;
  const { files } = JSON.parse(readFileSync(join(REPO_ROOT, "scripts/ci/vitest-shard-durations.json"), "utf8"));
  return measuredTime(candidates, files) > ONE_RUNNER_MS;
}

function relatedTests(tests, { prTests = false, candidates = null, shard = null } = {}) {
  return {
    label: "unit tests (related)",
    ...(candidates
      ? { command: "node", env: { PUBMAX_TEST_CANDIDATES: JSON.stringify(candidates) } }
      : { command: "node_modules/.bin/vitest" }),
    args: [
      ...(candidates ? ["scripts/vitest-related.mjs"] : []),
      "related",
      "--run",
      // Two on a shared laptop. A CI runner has four cores and no other work.
      `--maxWorkers=${prTests ? 4 : 2}`,
      // The last reporter keeps late parts cold, and the disk cache would warm them again.
      "--fsModuleCache=false",
      ...["default", ...(process.env.GITHUB_ACTIONS === "true" ? ["github-actions"] : []), "./scripts/ci/coldLateImports.mjs"]
        .map((reporter) => `--reporter=${reporter}`),
      ...(shard ? [`--shard=${shard}`] : []),
      // Vitest may keep fewer files than there are runners. The committed map test is always one of them.
      ...(prTests && !shard ? [] : ["--passWithNoTests"]),
      ...POSTGRES_BACKED_SUITES.flatMap((suite) => ["--exclude", suite]),
      ...tests.map((path) => path.startsWith("-") ? `./${path}` : path),
    ],
  };
}

/**
 * The quick checks a plan runs. runTogether starts them, and slowSteps run after them.
 * @param {ReturnType<typeof planChecks>} plan
 * @param {string[]} [deadcodeOptions]
 * @returns {{ label: string, command: string, args: string[], after?: string, env?: Record<string, string> }[]}
 */
export function checkSteps(plan, deadcodeOptions = []) {
  const steps = [];
  if (plan.lint.length > 0) {
    steps.push({
      label: "eslint (changed files)",
      command: "node_modules/.bin/eslint",
      args: ["--no-warn-ignored", ...plan.lint],
    });
  }
  if (plan.workflowLint) steps.push({ label: "workflow lint", command: "npm", args: ["run", "lint:workflows"] });
  if (plan.typecheck.length > 0) {
    steps.push({ label: "route types", command: "node_modules/.bin/next", args: ["typegen"] });
    steps.push({
      label: "typecheck (changed files and direct importers)",
      // It reads the route types that this step writes.
      after: "route types",
      command: "node",
      args: ["node_modules/@typescript/native/lib/tsc.js", "--noEmit", "-p", `${TSCONFIG_DIR}/tsconfig.json`],
    });
  }
  if (plan.dbTypes) steps.push({ label: "db:types:check", command: "npm", args: ["run", "db:types:check"] });
  if (plan.e2eSkips) {
    steps.push({ label: "gate:e2e-skips", command: "npm", args: ["run", "gate:e2e-skips"] });
    // next-env.d.ts brings in the route types here too.
    steps.push({ label: "typecheck:e2e", command: "npm", args: ["run", "typecheck:e2e"], after: "route types" });
  }
  if (plan.e2eWaits) steps.push({ label: "gate:e2e-waits", command: "npm", args: ["run", "gate:e2e-waits"] });
  steps.push({ label: "gate:unique-migrations", command: "npm", args: ["run", "gate:unique-migrations"] });
  steps.push({ label: "gate:css-hygiene", command: "npm", args: ["run", "gate:css-hygiene"] });
  steps.push({ label: "gate:lint-ratchet", command: "npm", args: ["run", "gate:lint-ratchet"] });
  steps.push({ label: "deadcode", command: "npm", args: ["run", "deadcode", ...deadcodeOptions] });
  steps.push({ label: "gate:no-python-network", command: "npm", args: ["run", "gate:no-python-network"] });
  // A new advisory needs no diff. Keep the local audit alongside Security CI.
  steps.push({ label: "dependency audit", command: "node", args: ["scripts/resilient-audit.mjs"] });
  steps.push({
    label: "install-script allowlist",
    command: "node",
    args: ["scripts/ci/install-script-allowlist.mjs", "--check"],
  });
  return steps;
}

/**
 * validate-data stays after the tests: their global setup rebuilds the gitignored
 * venue detail pair that its parity check reads.
 */
function slowSteps(plan, candidates) {
  const steps = [];
  if (plan.tests.length > 0 && candidates?.length !== 0) steps.push(relatedTests(plan.tests, { candidates }));
  if (plan.validateData) steps.push({ label: "validate-data", command: "npm", args: ["run", "validate-data"] });
  return steps;
}

/** The tsconfig the scoped typecheck reads: the root one, narrowed to these files and the ambient types. */
function writeScopedTsconfig(files) {
  const git = (...args) => execFileSync("git", args, { cwd: REPO_ROOT, encoding: "utf8" });
  const ambient = ["next-env.d.ts", ...git("ls-files", "*.d.ts").split("\n").filter(Boolean)];
  // next typegen writes these; validator.ts is left out because it imports every route.
  const routeTypes = [".next/types/routes.d.ts", ".next/types/link.d.ts", ".next/types/cache-life.d.ts", ".next/types/root-params.d.ts"];
  const dir = join(REPO_ROOT, TSCONFIG_DIR);
  mkdirSync(dir, { recursive: true });
  const config = {
    extends: join(REPO_ROOT, "tsconfig.json"),
    // The full program reaches @types/geojson through a map dependency, so a
    // narrowed one names it, or GeoJSON.* reads as an unknown namespace.
    compilerOptions: { incremental: false, types: ["node", "geojson"] },
    include: [],
    files: [...ambient, ...routeTypes, ...files].map((file) => join(REPO_ROOT, file)),
  };
  writeFileSync(join(dir, "tsconfig.json"), `${JSON.stringify(config, null, 2)}\n`);
}

function changedSince(base, prTests) {
  const git = (...args) => execFileSync("git", args, { cwd: REPO_ROOT, encoding: "utf8" });
  const changed = new Map();
  const entries = git("diff", "--name-status", "-z", "--no-renames", base, ...(prTests ? ["HEAD"] : []), "--").split("\0");
  for (let index = 0; index < entries.length - 1; index += 2) {
    const status = entries[index];
    const path = entries[index + 1];
    changed.set(path, { path, status: status === "D" ? "D" : status === "A" ? "A" : "M" });
  }
  if (!prTests) {
    for (const path of git("ls-files", "-z", "--others", "--exclude-standard").split("\0").filter(Boolean)) {
      changed.set(path, { path, status: "A" });
    }
  }
  return [...changed.values()].sort((a, b) => a.path.localeCompare(b.path));
}

function mergeBase(env) {
  if (env.PUBMAX_VERIFY_BASE) return env.PUBMAX_VERIFY_BASE;
  try {
    return execFileSync("git", ["merge-base", "HEAD", "origin/main"], { cwd: REPO_ROOT, encoding: "utf8" }).trim();
  } catch {
    return null;
  }
}

/** The command as a log line, with the PostgreSQL excludes folded into a count. */
function shown(step) {
  const words = [];
  let excludes = 0;
  for (let i = 0; i < step.args.length; i += 1) {
    if (step.args[i] === "--exclude") {
      excludes += 1;
      i += 1;
    } else words.push(step.args[i]);
  }
  const folded = excludes > 0 ? [`--exclude <${excludes} PostgreSQL suites>`] : [];
  return [step.command, ...folded, ...words].join(" ");
}

function run(step) {
  console.log(`\n[verify:changed] ▶ ${step.label}: ${shown(step)}`);
  const started = Date.now();
  const result = spawnSync(step.command, step.args, {
    cwd: REPO_ROOT,
    stdio: "inherit",
    env: { ...process.env, ...step.env },
  });
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  const ok = result.status === 0;
  console.log(`[verify:changed] ${ok ? "✔" : "✘"} ${step.label} (${seconds}s)`);
  return ok;
}

// Knip and the typecheck hold the most memory. Three fit beside a second agent's run on one Mac.
const QUICK_LIMIT = 3;

/** One quick check, its output held back so that the lines of two checks never mix. */
function runQuietly(step) {
  return new Promise((resolveStep) => {
    const started = Date.now();
    const output = [];
    const child = spawn(step.command, step.args, {
      cwd: REPO_ROOT,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, ...step.env },
    });
    child.stdout.on("data", (chunk) => output.push(chunk));
    child.stderr.on("data", (chunk) => output.push(chunk));
    child.once("error", (error) => output.push(Buffer.from(`${error.message}\n`)));
    child.once("close", (code) => {
      const ok = code === 0;
      console.log(`\n[verify:changed] ▶ ${step.label}: ${shown(step)}`);
      process.stdout.write(Buffer.concat(output));
      console.log(`[verify:changed] ${ok ? "✔" : "✘"} ${step.label} (${((Date.now() - started) / 1000).toFixed(1)}s)`);
      resolveStep(ok);
    });
  });
}

/**
 * Runs every step, QUICK_LIMIT at a time, and returns the labels that failed.
 * A step with `after` waits for that step to end, and still runs when it failed.
 */
async function runTogether(steps) {
  const waiting = [...steps];
  const running = new Map();
  const failed = [];
  while (waiting.length > 0 || running.size > 0) {
    for (const step of [...waiting]) {
      if (running.size >= QUICK_LIMIT) break;
      if ([...waiting, ...running.keys()].some((other) => other.label === step.after)) continue;
      waiting.splice(waiting.indexOf(step), 1);
      running.set(step, runQuietly(step).then((ok) => {
        running.delete(step);
        if (!ok) failed.push(step.label);
      }));
    }
    await Promise.race(running.values());
  }
  return failed;
}

// Knip compares only size and mtime. A same-size edit that restores mtime can hide an unused export.
// Give each local tree state its own graph and keep only the current one.
function localDeadcodeOptions(files) {
  if (process.env.CI || process.env.GITHUB_ACTIONS || process.platform === "win32") return [];
  const root = join(REPO_ROOT, TSCONFIG_DIR, "knip");
  const hash = createHash("sha256").update(process.version);
  for (const file of [...files, "node_modules/.package-lock.json"]) {
    hash.update(JSON.stringify([file, fileState(join(REPO_ROOT, file))]));
  }
  const key = hash.digest("hex");
  mkdirSync(root, { recursive: true });
  for (const previous of readdirSync(root)) {
    if (previous !== key && /^[a-f0-9]{64}$/.test(previous)) rmSync(join(root, previous), { recursive: true, force: true });
  }
  return ["--", "--cache", "--cache-location", join(root, key)];
}

async function main() {
  // "--pr-tests 1/3" runs one runner's share. "--pr-tests-split" says whether the other runners have a share.
  const splitOnly = process.argv[2] === "--pr-tests-split";
  const prTests = splitOnly || process.argv[2] === "--pr-tests";
  const shard = prTests && !splitOnly ? process.argv[3] : null;
  if (prTests && !splitOnly && !/^[1-9]\d*\/[1-9]\d*$/.test(shard ?? "")) {
    console.error("[verify:changed] --pr-tests needs its share, such as 1/3.");
    process.exit(1);
  }
  const base = prTests ? "HEAD^1" : mergeBase(process.env);
  if (!base) {
    console.error("[verify:changed] No merge-base with origin/main. Fetch origin/main or set PUBMAX_VERIFY_BASE.");
    process.exit(1);
  }

  const changed = changedSince(base, prTests);
  const files = execFileSync("git", ["ls-files", "-z", prTests ? "-c" : "-co", "--exclude-standard"], { cwd: REPO_ROOT, encoding: "utf8" })
    .split("\0").filter(Boolean);
  const sources = files.filter((path) => SOURCE.test(path) && !path.startsWith("node_modules/"));
  const readText = (path) => readFileSync(join(REPO_ROOT, path), "utf8");
  const { importers, runtimeImporters } = importGraphs(sources, readText, changed.map((file) => file.path));
  const plan = planChecks({
    changed,
    importers,
    testFiles: sources.filter((path) => TEST_FILE.test(path)),
    readText,
  });

  if (prTests) {
    // Exercise the committed map even for a diff with no related unit tests.
    const tests = [...new Set([...plan.tests, "__tests__/fairPint.test.ts"])];
    const candidates = testCandidates(tests, runtimeImporters);
    const split = splitsOverRunners(candidates);
    if (splitOnly) {
      console.log(`split=${split}`);
      return;
    }
    console.log(`[verify:changed] ${changed.length} changed file(s) since ${base.slice(0, 12)}.`);
    console.log(`[verify:changed] Unit tests that could reach the change: ${candidates ? candidates.length : "all"}. ${split ? `This runner takes share ${shard}.` : "One runner takes them all."}`);
    if (!split && !shard.startsWith("1/")) return;
    if (!run(relatedTests(tests, { prTests: true, candidates, shard: split ? shard : null }))) process.exit(1);
    return;
  }
  console.log(`[verify:changed] ${changed.length} changed file(s) since ${base.slice(0, 12)}.`);
  console.log(
    `[verify:changed] Scoped: lint ${plan.lint.length}, typecheck ${plan.typecheck.length}, related sources ${plan.tests.length}.`,
  );
  if (plan.typecheck.length > 0) writeScopedTsconfig(plan.typecheck);
  const candidates = testCandidates(plan.tests, runtimeImporters);
  console.log(`[verify:changed] Unit tests that could reach the change: ${candidates ? candidates.length : "all"}.`);

  // Every quick check reports before the slow tests start, so one run shows all of their failures.
  const runAll = (steps) => steps.filter((step) => !run(step)).map((step) => step.label);
  const slow = slowSteps(plan, candidates);
  const failed = await runTogether(checkSteps(plan, localDeadcodeOptions(files)));
  if (failed.length === 0) failed.push(...runAll(slow));
  else if (slow.length > 0) {
    console.error(`\n[verify:changed] Not run: ${slow.map((step) => step.label).join(", ")}. Fix the failed checks first.`);
  }
  if (failed.length > 0) {
    console.error(`\n[verify:changed] FAILED: ${failed.join(", ")}`);
    // Not process.exit: it drops the check output that a pipe has not taken yet.
    process.exitCode = 1;
    return;
  }
  console.log("\n[verify:changed] All change-scoped checks passed. The full unit suite and the RLS session tests run in GitHub CI.");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
