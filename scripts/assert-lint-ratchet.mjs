#!/usr/bin/env node
// The counts of old sites may not rise. A count that is edited by hand passes ESLint and the
// CSS gate, so this compares the two count files with the base revision.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { ratchetErrors } from "../lib/pastBugFence.mjs";

const LINT = "eslint-suppressions.json";
const CSS = "scripts/css-prefix-order-baseline.json";

const git = (...args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const flag = process.argv.indexOf("--base");
// CI checks out the merge commit of a pull request with one parent of history. Its first
// parent is the base.
const defaultBase = () => (process.env.GITHUB_ACTIONS ? "HEAD^1" : git("merge-base", "HEAD", "origin/main").trim());
const base = flag > 0 ? process.argv[flag + 1] : defaultBase();

const lintCounts = (lint) =>
  Object.fromEntries(
    Object.entries(lint).flatMap(([file, rules]) => Object.entries(rules).map(([rule, { count }]) => [`${file}\t${rule}`, count])),
  );
const cssCounts = (css) => Object.fromEntries(Object.entries(css).map(([file, count]) => [`${file}\tbackdrop-filter order`, count]));

const renamed = Object.fromEntries(
  git("diff", "--name-status", "-M", "--diff-filter=R", base)
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split("\t"))
    .map(([, from, to]) => [to, from]),
);

const errors = [];
for (const [path, counts] of [[LINT, lintCounts], [CSS, cssCounts]]) {
  let before;
  try {
    before = JSON.parse(git("show", `${base}:${path}`));
  } catch {
    // The revision that adds a count file has nothing to compare it with.
    console.log(`Lint ratchet: ${path} is new since ${base}.`);
    continue;
  }
  errors.push(...ratchetErrors(counts(before), counts(JSON.parse(readFileSync(path, "utf8"))), renamed));
}
if (errors.length > 0) {
  console.error(errors.join("\n"));
  process.exitCode = 1;
} else console.log("Lint ratchet passed.");
