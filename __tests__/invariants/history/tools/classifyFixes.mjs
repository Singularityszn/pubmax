#!/usr/bin/env node
// Puts every fix commit on a ref into exactly one bucket by the files it changed.
//
//   node __tests__/invariants/history/tools/classifyFixes.mjs [--ref origin/main] [--json out.json]
//
// The list is `git log <ref> -E --grep='^fix'`, and the files of each commit are
// those of `git show --stat --name-only`. One `git log --cc --name-only` call
// returns the same names for all commits at once.
//
// Bucket order is precedence: the first rule that matches wins.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(name);
  return index === -1 ? fallback : args[index + 1];
};
const ref = option("--ref", "origin/main");
const jsonPath = option("--json", null);

const isTest = (file) =>
  file.startsWith("__tests__/") || file.startsWith("e2e/") || /\.(test|spec)\.[cm]?[jt]sx?$/.test(file);
const isServerOrStore = (file) =>
  /^lib\/.*\.server\.[cm]?ts$/.test(file) ||
  /^lib\/.*Store\.ts$/.test(file) ||
  file.startsWith("app/api/") ||
  file.startsWith("supabase/");
const isLib = (file) => file.startsWith("lib/") && /\.(ts|mjs)$/.test(file) && !/\.d\.(ts|mts)$/.test(file);
const isPureLib = (file) => isLib(file) && !isServerOrStore(file);
// The rule that keeps a commit out of "pure logic": a component, an app .tsx or any CSS.
const blocksPure = (file) =>
  file.startsWith("components/") || (file.startsWith("app/") && file.endsWith(".tsx")) || file.endsWith(".css");
const isInterface = (file) =>
  blocksPure(file) ||
  (file.startsWith("app/") && !file.startsWith("app/api/")) ||
  (file.startsWith("lib/") && file.endsWith(".tsx")) ||
  file.startsWith("ios/") ||
  file.startsWith("android/") ||
  file.startsWith("desktop/") ||
  (file.startsWith("public/") && !file.startsWith("public/data/"));
const isData = (file) =>
  file.startsWith("data/") || file.startsWith("public/data/") || file.startsWith("scripts/harvest/");

const BUCKETS = ["pure logic", "server and store", "interface", "data", "tooling", "no files (merge commit)"];

function bucketOf(files) {
  if (files.length === 0) return "no files (merge commit)";
  if (files.some(isPureLib) && !files.some(blocksPure)) return "pure logic";
  if (files.some(isServerOrStore)) return "server and store";
  if (files.some(isInterface)) return "interface";
  if (files.some(isData)) return "data";
  return "tooling";
}

function scopeOf(subject) {
  const match = /^fix(?:\(([^)]*)\))?!?:/.exec(subject);
  if (!match) return "(subject is not a fix)";
  return match[1] ?? "(no scope)";
}

export function readFixCommits(gitRef = ref) {
  const raw = execFileSync(
    "git",
    ["log", gitRef, "-E", "--grep=^fix", "--cc", "--name-only", "--format=%x00%H%x01%P%x01%ad%x01%s", "--date=short"],
    { encoding: "utf8", maxBuffer: 1 << 30 },
  );
  return raw
    .split("\0")
    .filter(Boolean)
    .map((record) => {
      const [header, ...rest] = record.split("\n");
      const [sha, parents, date, subject] = header.split("\x01");
      const files = rest.map((line) => line.trim()).filter(Boolean);
      const bucket = bucketOf(files);
      return {
        sha,
        parents: parents.split(" ").filter(Boolean),
        date,
        subject,
        scope: scopeOf(subject),
        bucket,
        files,
        pureFiles: files.filter(isPureLib),
        // Strict: the commit changed pure lib files and tests only.
        strictPure: bucket === "pure logic" && files.every((file) => isPureLib(file) || isTest(file)),
        touchedTest: files.some(isTest),
      };
    });
}

function table(rows) {
  const width = Math.max(...rows.map(([label]) => label.length));
  return rows.map(([label, count]) => `  ${label.padEnd(width)}  ${String(count).padStart(5)}`).join("\n");
}

function countBy(items, key) {
  const counts = new Map();
  for (const item of items) counts.set(key(item), (counts.get(key(item)) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const commits = readFixCommits();
  const fixSubjects = commits.filter((commit) => commit.subject.startsWith("fix"));
  const pure = commits.filter((commit) => commit.bucket === "pure logic");
  const byBucket = new Map(countBy(commits, (commit) => commit.bucket));

  console.log(`ref ${ref}: ${commits.length} commits match --grep='^fix'`);
  console.log(`  ${fixSubjects.length} have a subject that starts with "fix"; the rest match on a body line`);
  console.log("\nBUCKETS");
  console.log(table(BUCKETS.map((bucket) => [bucket, byBucket.get(bucket) ?? 0])));
  console.log("\nPURE LOGIC");
  console.log(
    table([
      ["all", pure.length],
      ["changed pure lib files and tests only (strict)", pure.filter((commit) => commit.strictPure).length],
      ["also changed a server, store, API or migration file", pure.filter((c) => c.files.some(isServerOrStore)).length],
      ["also added or changed a test file", pure.filter((commit) => commit.touchedTest).length],
      ["changed no test file", pure.filter((commit) => !commit.touchedTest).length],
    ]),
  );
  console.log("\nPURE LOGIC BY SCOPE");
  console.log(table(countBy(pure, (commit) => commit.scope)));

  if (jsonPath) {
    writeFileSync(jsonPath, JSON.stringify(commits, null, 1));
    console.log(`\nwrote ${commits.length} commits to ${jsonPath}`);
  }
}
