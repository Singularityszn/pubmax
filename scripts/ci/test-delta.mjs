#!/usr/bin/env node
// Reports how much a pull request grows the test suite. It never fails the job: the numbers are a
// prompt to check each new test against the keep bar in AGENTS.md, not a gate. Counting
// declarations keeps the result deterministic, unlike CI timings.
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";

const NET_DECLARATIONS_TO_FLAG = 8;
const NET_LINES_TO_FLAG = 150;
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
const NOT_A_CASE = "describe|beforeEach|afterEach|beforeAll|afterAll|use|step|extend|info|setTimeout|slow|configure";
const TEST_CASE = new RegExp(`^\\s*(?:it|test)(?:\\.(?!(?:${NOT_A_CASE})\\b)\\w+)*\\s*[(<]`);

const kindOf = (path) => (path.startsWith("e2e/") ? "browser" : path.startsWith("__tests__/") ? "unit" : "other");

/** @param {string} diff output of `git diff -U0 --no-renames base...head` */
function countTestDelta(diff) {
  const kinds = { unit: 0, browser: 0, other: 0 };
  const newTestFiles = [];
  let netLines = 0;
  let path = null;
  let file = null;
  let inHunk = false;
  const flush = () => {
    if (file?.isNew && TEST_FILE.test(file.target)) newTestFiles.push(file.target);
  };
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      flush();
      path = null;
      inHunk = false;
      file = { target: line.replace(/^diff --git a\/.+? b\//, ""), isNew: false };
      continue;
    }
    if (line.startsWith("@@")) {
      inHunk = true;
      continue;
    }
    if (!inHunk && line.startsWith("new file mode") && file) file.isNew = true;
    if (!inHunk && line.startsWith("--- ")) {
      const source = line.slice(4).replace(/^a\//, "");
      path = TEST_FILE.test(source) ? source : null;
      continue;
    }
    if (!inHunk && line.startsWith("+++ ")) {
      const target = line.slice(4).replace(/^b\//, "");
      if (TEST_FILE.test(target)) path = target;
      else if (target !== "/dev/null") path = null;
      continue;
    }
    if (!path) continue;
    const sign = line[0] === "+" ? 1 : line[0] === "-" ? -1 : 0;
    if (sign === 0) continue;
    netLines += sign;
    if (TEST_CASE.test(line.slice(1))) kinds[kindOf(path)] += sign;
  }
  flush();
  return { kinds, net: kinds.unit + kinds.browser + kinds.other, netLines, newTestFiles };
}

function render(delta) {
  const signed = (n) => (n > 0 ? `+${n}` : String(n));
  const flagged = delta.net > NET_DECLARATIONS_TO_FLAG || delta.netLines > NET_LINES_TO_FLAG;
  const lines = [
    "### Test growth",
    "",
    "| Measure | This PR | Flag above |",
    "| --- | --- | --- |",
    `| Net new test declarations | ${signed(delta.net)} (unit ${signed(delta.kinds.unit)}, browser ${signed(delta.kinds.browser)}, other ${signed(delta.kinds.other)}) | ${NET_DECLARATIONS_TO_FLAG} |`,
    `| Net test lines | ${signed(delta.netLines)} | ${NET_LINES_TO_FLAG} |`,
    `| New test files | ${delta.newTestFiles.length} | - |`,
  ];
  if (delta.newTestFiles.length > 0) {
    lines.push("", "New test files:", ...delta.newTestFiles.map((file) => `- \`${file}\``));
  }
  lines.push(
    "",
    flagged
      ? "This PR grows the suite past the flag. Keep each new test only if it clears the keep bar in AGENTS.md (Tests). Proof of a fix belongs in the PR's Verification section."
      : "Growth is under the flag. A new test still needs to clear the keep bar in AGENTS.md (Tests).",
  );
  return { markdown: `${lines.join("\n")}\n`, flagged };
}

function readArg(name) {
  const index = process.argv.indexOf(name);
  const value = index >= 0 ? process.argv[index + 1] : undefined;
  if (!value) throw new Error(`Usage: node scripts/ci/test-delta.mjs --base <sha> --head <sha> (missing ${name})`);
  return value;
}

try {
  const base = readArg("--base");
  const head = readArg("--head");
  const diff = execFileSync("git", ["diff", "-U0", "--no-color", "--no-ext-diff", "--no-renames", `${base}...${head}`], {
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
  const delta = countTestDelta(diff);
  const { markdown, flagged } = render(delta);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown);
  process.stdout.write(markdown);
  if (flagged) {
    const files = delta.newTestFiles.length > 0 ? ` and ${delta.newTestFiles.length} new test file(s)` : "";
    console.log(
      `::warning title=Test growth::This PR adds ${delta.net} net test declarations and ${delta.netLines} net test lines${files}. ` +
        `Flag: above ${NET_DECLARATIONS_TO_FLAG} declarations or ${NET_LINES_TO_FLAG} lines. Keep a new test only if it clears the keep bar in AGENTS.md.`,
    );
  }

} catch (error) {
  console.warn(`Test growth report unavailable: ${error.message}`);
}
