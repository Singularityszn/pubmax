#!/usr/bin/env node
// Proves the history properties against the code as it was before each fix.
//
//   node __tests__/invariants/history/tools/prefix.mjs validate [class] [--keep] [--json <file>]  run every ledger case
//   node __tests__/invariants/history/tools/prefix.mjs case <file> <test> [sha]   run one test on this checkout or before <sha>
//   node __tests__/invariants/history/tools/prefix.mjs materialise <sha>          write lib/ and components/ at <sha>^ under .prefix/<sha>/
//   node __tests__/invariants/history/tools/prefix.mjs clean                      delete .prefix/
//
// `validate` deletes .prefix/ when it ends, because lint walks every folder that
// is left there. `--keep` leaves the copies for `case`. Git ignores the folder.
// The exit status is 1 when a case is not caught or a class fails on this checkout.
//
// A case counts as CAUGHT only when the named test fails with a fast-check
// counterexample ("Property failed after ..."). An import error, a missing
// export or a type error is reported as BROKEN, never as a catch.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { LEDGER } from "./ledger.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const historyDir = path.dirname(here);
const root = path.resolve(historyDir, "../../..");
const prefixDir = path.join(historyDir, ".prefix");
const config = path.join(here, "vitest.prefix.config.mts");
// The source folders that are copied as they were before the fix.
const COPIED = ["lib", "components"];
// Folders a pre-fix file may reach with a relative import. They resolve to this checkout.
const LINKED = ["data", "public", "scripts", "app", "node_modules", "package.json", "tsconfig.json"];

function git(...args) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 1 << 30 }).trim();
}

function materialise(sha) {
  const full = git("rev-parse", `${sha}^{commit}`);
  const dir = path.join(prefixDir, full.slice(0, 9));
  if (existsSync(path.join(dir, "lib"))) return dir;
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(prefixDir, ".gitignore"), "*\n");
  const present = git("ls-tree", "--name-only", `${full}^`, ...COPIED).split("\n").filter(Boolean);
  const archive = execFileSync("git", ["archive", `${full}^`, ...present], { cwd: root, maxBuffer: 1 << 30 });
  execFileSync("tar", ["-x", "-C", dir], { input: archive });
  for (const name of LINKED) {
    if (existsSync(path.join(root, name))) symlinkSync(path.join(root, name), path.join(dir, name));
  }
  return dir;
}

function runCase(file, test, prefixRoot) {
  const out = path.join(prefixDir, `result-${process.pid}.json`);
  mkdirSync(prefixDir, { recursive: true });
  rmSync(out, { force: true });
  const env = { ...process.env };
  if (prefixRoot) env.HISTORY_PREFIX_ROOT = prefixRoot;
  else delete env.HISTORY_PREFIX_ROOT;
  const run = spawnSync(
    "npx",
    ["vitest", "run", "--config", config, path.join("__tests__/invariants/history", file), "-t", test, "--reporter=json", `--outputFile=${out}`],
    { cwd: root, env, encoding: "utf8", maxBuffer: 1 << 28 },
  );
  if (!existsSync(out)) return { outcome: "BROKEN", detail: (run.stderr || run.stdout).split("\n").slice(0, 6).join(" | ") };
  const report = JSON.parse(readFileSync(out, "utf8"));
  const tests = report.testResults.flatMap((suite) =>
    suite.assertionResults.filter((result) => result.status !== "skipped" && result.status !== "pending"));
  if (tests.length === 0) {
    const message = report.testResults.map((suite) => suite.message).filter(Boolean).join(" ");
    return { outcome: "BROKEN", detail: message.slice(0, 400) || `no test matched "${test}"` };
  }
  const failed = tests.filter((result) => result.status === "failed");
  if (failed.length === 0) return { outcome: "PASSES", detail: `${tests.length} test(s)` };
  const message = failed.map((result) => result.failureMessages.join("\n")).join("\n");
  const counterexample = /Property failed after (\d+) tests[\s\S]*?Counterexample: (.*)/.exec(message);
  if (!counterexample) return { outcome: "BROKEN", detail: message.split("\n").slice(0, 3).join(" | ").slice(0, 400) };
  const seed = /seed: (-?\d+)/.exec(message)?.[1] ?? "?";
  const reason = /\nGot ([^\n]*)/.exec(message)?.[1] ?? "";
  return {
    outcome: "CAUGHT",
    detail: `after ${counterexample[1]} runs, seed ${seed}: ${counterexample[2].slice(0, 300)}`,
    reason: reason.replace(/\u001b\[\d+m/g, "").slice(0, 200),
  };
}

function validate(only, keep, jsonPath) {
  const rows = [];
  for (const entry of LEDGER) {
    if (only && entry.class !== only) continue;
    const main = runCase(entry.file, ".", null);
    rows.push({ class: entry.class, file: entry.file, sha: "main", test: "(all)", ...main });
    console.log(`${entry.class.padEnd(26)} main       ${main.outcome}  ${main.detail}`);
    for (const fix of entry.cases) {
      let result;
      try {
        result = runCase(entry.file, fix.test, materialise(fix.sha));
      } catch (error) {
        result = { outcome: "BROKEN", detail: String(error).slice(0, 300) };
      }
      rows.push({ class: entry.class, file: entry.file, sha: fix.sha, subject: git("log", "-1", "--format=%s", fix.sha), test: fix.test, ...result });
      console.log(`${entry.class.padEnd(26)} ${fix.sha.slice(0, 9)}^ ${result.outcome}  ${fix.test}\n${" ".repeat(38)}${result.detail}${result.reason ? `\n${" ".repeat(38)}${result.reason}` : ""}`);
    }
  }
  const cases = rows.filter((row) => row.sha !== "main");
  // A commit is caught when at least one of its cases fails with a counterexample.
  const commits = new Map();
  for (const row of cases) {
    const held = commits.get(row.sha) ?? { fix: /^fix/.test(row.subject), caught: false, broken: true };
    commits.set(row.sha, { fix: held.fix, caught: held.caught || row.outcome === "CAUGHT", broken: held.broken && row.outcome === "BROKEN" });
  }
  const fixes = [...commits.values()].filter((commit) => commit.fix);
  const extra = [...commits.values()].filter((commit) => !commit.fix);
  console.log(`\nCATCH RATE: of ${fixes.length} historical fix commits tested, the properties catch ${fixes.filter((commit) => commit.caught).length}.`);
  console.log(`  cases: ${cases.length} run, ${cases.filter((row) => row.outcome === "CAUGHT").length} caught, ${cases.filter((row) => row.outcome === "PASSES").length} pass on pre-fix code (prove nothing), ${cases.filter((row) => row.outcome === "BROKEN").length} could not load`);
  if (extra.length > 0) console.log(`  also caught: ${extra.filter((commit) => commit.caught).length} of ${extra.length} commits whose subject does not start with "fix"`);
  const red = rows.filter((row) => row.sha === "main" && row.outcome !== "PASSES");
  console.log(`  on this checkout: ${rows.filter((row) => row.sha === "main").length - red.length} of ${rows.filter((row) => row.sha === "main").length} classes pass${red.length ? `, FAILING: ${red.map((row) => row.class).join(", ")}` : ""}`);
  if (jsonPath) writeFileSync(jsonPath, `${JSON.stringify(rows, null, 1)}\n`);
  if (!keep) rmSync(prefixDir, { recursive: true, force: true });
  if (red.length > 0 || cases.some((row) => row.outcome !== "CAUGHT")) process.exitCode = 1;
}

const words = process.argv.slice(2);
const keep = words.includes("--keep");
const jsonAt = words.indexOf("--json");
const jsonPath = jsonAt === -1 ? null : path.resolve(words[jsonAt + 1]);
const [command, argument] = words.filter((word, index) => word !== "--keep" && index !== jsonAt && (jsonAt === -1 || index !== jsonAt + 1));
if (command === "materialise") console.log(materialise(argument));
else if (command === "clean") rmSync(prefixDir, { recursive: true, force: true });
else if (command === "validate") validate(argument, keep, jsonPath);
else if (command === "case") console.log(runCase(argument, process.argv[4], process.argv[5] ? materialise(process.argv[5]) : null));
else console.log("usage: prefix.mjs validate [class] [--keep] [--json <file>] | case <file> <test> [sha] | materialise <sha> | clean");
