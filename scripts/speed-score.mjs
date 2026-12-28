#!/usr/bin/env node
/*
 * Lighthouse performance scores for four pages, on mobile and desktop.
 *
 *   node scripts/speed-score.mjs score <origin> [--page home|map|plan|pub] [--out file] [--against file]
 *   node scripts/speed-score.mjs build <checkout>
 *   node scripts/speed-score.mjs compare <base checkout> <head checkout> [--page name] [--rounds n]
 *
 * `score` reports and never fails on a drop. `compare` serves two built
 * checkouts on this machine, takes turns between them and exits 1 on a change
 * larger than the measured noise. With --rounds above 1 it only measures: point both
 * arguments at the same commit to see the noise. docs/PERFORMANCE_BUDGETS.md,
 * "The speed score", owns the method and the measured noise.
 */
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";

const LIGHTHOUSE = "lighthouse@13.9.1";
// PageSpeed has no GPU either: software WebGL gives /map the score it reports.
const CHROME_FLAGS = "--headless=new --use-angle=swiftshader --enable-unsafe-swiftshader --disable-gpu";
const PAGES = { home: "/", map: "/map", plan: "/plan", pub: "/pubs/venue-eltcmh" };
// Every response sends Cross-Origin-Opener-Policy: same-origin. A load that starts on about:blank
// moves to a new renderer, and Chrome can commit the page there before the trace reaches it
// (NO_NAVSTART). A load that starts on the same origin stays in the renderer the trace follows.
const START_PAGE = "/robots.txt";
const FORMS = ["mobile", "desktop"];
const RUNS = 3;
// The largest change between two scores of one commit (docs/PERFORMANCE_BUDGETS.md, "The speed score").
const NOISE = 3;
const LIVE_NOISE = { mobile: 8, desktop: 3 };
// Software WebGL alone blocks the map pages for so long that their score cannot fall further, so
// blocking time is judged as well. Identical builds stay inside the share; quick pages stay under the floor.
const TBT_NOISE = { share: 0.21, floorMs: 300 };
const DIST_DIR = ".next-speed";

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const signed = (value) => (value > 0 ? `+${value}` : String(value));

let lighthouseBin;
function load(url, form) {
  lighthouseBin ??= execFileSync("npx", ["--yes", `--package=${LIGHTHOUSE}`, "-c", "command -v lighthouse"], {
    encoding: "utf8", env: { ...process.env, npm_config_ignore_scripts: "true" },
  }).trim();
  const dir = mkdtempSync(path.join(tmpdir(), "speed-score-"));
  const file = path.join(dir, "report.json");
  try {
    execFileSync(lighthouseBin, [
      url, "--quiet", "--output=json", `--output-path=${file}`,
      "--only-categories=performance", "--no-enable-error-reporting", `--chrome-flags=${CHROME_FLAGS}`,
      `--blank-page=${new URL(START_PAGE, url)}`,
      ...(form === "desktop" ? ["--preset=desktop"] : []),
    ], { cwd: dir, stdio: ["ignore", "ignore", "inherit"], timeout: 180_000 });
    const { categories, audits, runtimeError } = JSON.parse(readFileSync(file, "utf8"));
    const score = categories.performance.score;
    if (runtimeError || score === null) throw new Error(`${url} (${form}) has no score: ${runtimeError?.message ?? "an audit failed"}`);
    return {
      score: Math.round(score * 100),
      lcpMs: Math.round(audits["largest-contentful-paint"].numericValue),
      tbtMs: Math.round(audits["total-blocking-time"].numericValue),
      cls: Number(audits["cumulative-layout-shift"].numericValue.toFixed(3)),
      largest: JSON.stringify(audits["lcp-breakdown-insight"]?.details ?? null).match(/"selector":"[^"]*?([^" >]+)"/)?.[1] ?? "unknown",
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Only a load that gave no score is repeated. It has no figure to judge, and its repeat is judged like any other load. */
function lighthouse(url, form) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return load(url, form);
    } catch (error) {
      if (attempt === 3) throw error;
      console.log(`No score for ${url} (${form}), attempt ${attempt} of 3.`);
    }
  }
}

const middle = (samples) => Object.fromEntries(Object.keys(samples[0]).filter((key) => key !== "largest").map((key) => [key, median(samples.map((sample) => sample[key]))]));
/** Two largest elements in one row of samples is the usual reason for two scores. */
const largest = (samples) => samples.map((sample) => `${sample.largest} ${sample.lcpMs}`).join(", ");
const spread = (samples) => samples.map((sample) => sample.score).join(" ");

function print(title, head, rows) {
  const table = [head, head.map(() => "---"), ...rows].map((row) => `| ${row.join(" | ")} |`).join("\n");
  console.log(`\n${title}\n\n${table}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### ${title}\n\n${table}\n\n`);
}

/** A pooled connection can be closed by the time the next request uses it. */
const get = (url) => fetch(url).catch(() => fetch(url));

/** The first load of a page renders it. No sample should pay for that. */
async function warm(origin, pages) {
  for (const page of pages) {
    const response = await get(origin + page);
    await response.text();
    if (!response.ok) throw new Error(`${origin}${page} answered ${response.status}`);
  }
}

async function liveVersion(origin) {
  const response = await get(`${origin}/api/version`);
  return response.ok ? (await response.json()).gitCommitSha ?? null : null;
}

async function score(origin, paths, { out, against }) {
  const commit = await liveVersion(origin);
  await warm(origin, paths);
  const last = against && existsSync(against) ? JSON.parse(readFileSync(against, "utf8")) : null;
  const pages = {};
  const rows = [];
  for (const page of paths) for (const form of FORMS) {
    const samples = Array.from({ length: RUNS }, () => lighthouse(origin + page, form));
    const now = middle(samples);
    const before = last?.pages[`${page} ${form}`]?.score;
    pages[`${page} ${form}`] = now;
    console.log(`${page} ${form}: ${spread(samples)}, largest paint, ms: ${largest(samples)}`);
    rows.push([page, form, now.score, spread(samples), before ?? "none", before === undefined ? "" : signed(now.score - before), now.lcpMs, now.tbtMs, now.cls]);
    if (before - now.score > LIVE_NOISE[form]) {
      console.log(`::warning title=Speed score dropped::${page} ${form} scores ${now.score}. It scored ${before} at ${last.commit}.`);
    }
  }
  print(`Speed score of ${origin} at ${commit ?? "an unnamed commit"}${last ? `, against ${last.commit}` : ""}`,
    ["page", "form", "score", "samples", "last", "change", "LCP ms", "TBT ms", "CLS"], rows);
  if (await liveVersion(origin) !== commit) throw new Error(`${origin} changed deployment during the run, so nothing is recorded`);
  if (out) writeFileSync(out, `${JSON.stringify({ commit, at: new Date().toISOString(), pages }, null, 2)}\n`);
}

/** The keyless browser-test environment: in-memory stores answer, so no "could not load" banner becomes the LCP. */
function serverEnv() {
  const printed = JSON.parse(execFileSync("npx", ["tsx", "scripts/print-e2e-server-env.ts"], {
    encoding: "utf8", env: { ...process.env, PUBMAX_E2E_KEYLESS: "1" },
  }));
  return { ...process.env, ...printed, NODE_OPTIONS: "--max-old-space-size=6144", NEXT_DIST_DIR: DIST_DIR };
}

async function serve(checkout, port, env, servers) {
  const origin = `http://localhost:${port}`;
  if (await fetch(origin).then(() => true, () => false)) throw new Error(`port ${port} is already in use`);
  const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--port", String(port)], { cwd: checkout, env, stdio: ["ignore", "ignore", "inherit"] });
  servers.push(child);
  for (let tries = 0; tries < 120; tries += 1) {
    if (child.exitCode !== null) break;
    if (await fetch(origin).then(() => true, () => false)) return origin;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`the server for ${checkout} did not start`);
}

/** What got worse by more than the noise, or an empty string. */
function slower(was, now) {
  if (was.score - now.score > NOISE) return `the score fell from ${was.score} to ${now.score}`;
  const added = now.tbtMs - was.tbtMs;
  return added > TBT_NOISE.floorMs && added > was.tbtMs * TBT_NOISE.share ? `blocking time rose from ${was.tbtMs} to ${now.tbtMs} ms` : "";
}

/**
 * Whether the third run can no longer make this page slower than the noise. The median of
 * three never leaves the range of the first two, so the worst case still to come is the
 * best base sample against the worst head sample.
 */
function settled({ base, head }) {
  const worst = (samples, key, pick) => pick(...samples.map((sample) => sample[key]));
  return !slower(
    { score: worst(base, "score", Math.max), tbtMs: worst(base, "tbtMs", Math.min) },
    { score: worst(head, "score", Math.min), tbtMs: worst(head, "tbtMs", Math.max) },
  );
}

async function compare(base, head, paths, rounds) {
  const env = serverEnv();
  const servers = [];
  const slowdowns = [];
  try {
    const origins = { base: await serve(base, 3611, env, servers), head: await serve(head, 3612, env, servers) };
    await warm(origins.base, paths);
    await warm(origins.head, paths);
    const rows = [];
    for (let round = 1; round <= rounds; round += 1) for (const page of paths) for (const form of FORMS) {
      const samples = { base: [], head: [] };
      const measure = () => {
        for (let run = 0; run < RUNS; run += 1) {
          for (const side of run % 2 ? ["head", "base"] : ["base", "head"]) samples[side].push(lighthouse(origins[side] + page, form));
          // A noise measurement (more than one round) keeps every run.
          if (rounds === 1 && run === RUNS - 2 && settled(samples)) break;
        }
        return slower(middle(samples.base), middle(samples.head));
      };
      // A slowdown is measured twice before it fails anyone.
      const slowdown = measure() && (rounds > 1 || measure());
      if (slowdown) slowdowns.push(`${page} ${form}: ${slowdown}`);
      const [was, now] = [middle(samples.base), middle(samples.head)];
      console.log(`${page} ${form}: base ${spread(samples.base)}, head ${spread(samples.head)}`);
      console.log(`${page} ${form} largest paint, ms: base ${largest(samples.base)}; head ${largest(samples.head)}`);
      rows.push([page, form, was.score, now.score, signed(now.score - was.score), `${spread(samples.base)} / ${spread(samples.head)}`, `${was.lcpMs} / ${now.lcpMs}`, `${was.tbtMs} / ${now.tbtMs}`]);
    }
    print("Speed score, base / head on one machine", ["page", "form", "base", "head", "change", "samples", "LCP ms", "TBT ms"], rows);
  } finally {
    for (const server of servers) server.kill("SIGTERM");
  }
  if (rounds > 1 || slowdowns.length === 0) return;
  for (const slowdown of slowdowns) console.log(`::error title=Slower than the base::${slowdown}`);
  process.exitCode = 1;
}

const { values, positionals: [command, ...targets] } = parseArgs({
  allowPositionals: true,
  options: { page: { type: "string" }, out: { type: "string" }, against: { type: "string" }, rounds: { type: "string", default: "1" } },
});
const paths = values.page === undefined ? Object.values(PAGES) : [PAGES[values.page]];
if (paths[0] === undefined) throw new Error(`--page is one of ${Object.keys(PAGES).join(", ")}`);
if (command === "score" && targets.length === 1) await score(new URL(targets[0]).origin, paths, values);
else if (command === "build" && targets.length === 1) execFileSync("npm", ["run", "build"], { cwd: targets[0], env: serverEnv(), stdio: "inherit" });
else if (command === "compare" && targets.length === 2) await compare(targets[0], targets[1], paths, Number(values.rounds));
else throw new Error("Usage: speed-score.mjs score <origin> | build <checkout> | compare <base> <head>");
