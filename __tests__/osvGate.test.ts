// WHICH OSV ADVISORIES FAIL A RUN (scripts/ci/osv-gate.mjs).
//
// On a pull request only an advisory the change adds fails: a vulnerable
// package the lockfile diff adds or moves to another version. One that main
// already ships is a warning, so a new advisory no longer turns every open
// pull request red. Without --base (main, the weekly run) every advisory
// fails. The script runs for real in a git repository, with a stand-in
// `osv-scanner` that reports the npm lockfile packages listed in VULNERABLE,
// in osv-scanner's JSON shape.

import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

const SCRIPT = join(process.cwd(), "scripts/ci/osv-gate.mjs");
const scratch = mkdtempSync(join(tmpdir(), "pubmax-osv-gate-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const bin = join(scratch, "bin");
mkdirSync(bin);
writeFileSync(join(bin, "osv-scanner"), `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
if (process.env.SCANNER_EXIT) process.exit(Number(process.env.SCANNER_EXIT));
if (process.env.SCANNER_REPORT !== undefined) {
  process.stdout.write(process.env.SCANNER_REPORT);
  process.exit(Number(process.env.SCANNER_STATUS));
}
const vulnerable = JSON.parse(process.env.VULNERABLE || "{}");
const root = path.resolve(process.argv.at(-1));
const results = [];
const walk = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === ".git") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (entry.name === "package-lock.json") {
      const lock = JSON.parse(fs.readFileSync(full, "utf8"));
      const packages = [];
      for (const [key, value] of Object.entries(lock.packages)) {
        const ids = vulnerable[key.replace(/^node_modules\\//, "") + "@" + value.version];
        if (ids) packages.push({ package: { name: key.replace(/^node_modules\\//, ""), version: value.version, ecosystem: "npm" }, vulnerabilities: ids.map((id) => ({ id })) });
      }
      if (packages.length) results.push({ source: { path: full, type: "lockfile" }, packages });
    }
  }
};
walk(root);
process.stdout.write(JSON.stringify({ results }));
process.exit(results.length ? 1 : 0);
`);
chmodSync(join(bin, "osv-scanner"), 0o755);

function git(repo: string, ...args: string[]): string {
  const result = spawnSync("git", ["-c", "core.hooksPath=/dev/null", ...args], { cwd: repo, encoding: "utf8" });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}

function lockfile(packages: Record<string, string>): string {
  return JSON.stringify({
    lockfileVersion: 3,
    packages: Object.fromEntries(Object.entries(packages).map(([name, version]) => [`node_modules/${name}`, { version }])),
  });
}

/** A repository whose first commit holds `base` and whose second holds `head`. */
function repository(base: Record<string, Record<string, string>>, head: Record<string, Record<string, string>>): string {
  const repo = mkdtempSync(join(scratch, "repo-"));
  git(repo, "init", "-q");
  const commit = (files: Record<string, Record<string, string>>, message: string) => {
    for (const [file, packages] of Object.entries(files)) {
      mkdirSync(join(repo, file, ".."), { recursive: true });
      writeFileSync(join(repo, file), lockfile(packages));
    }
    git(repo, "add", "-A");
    git(repo, "-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", message);
  };
  commit(base, "base");
  commit(head, "head");
  return repo;
}

function gate(repo: string, args: string[], env: Record<string, string> = {}) {
  return spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: repo,
    encoding: "utf8",
    env: { ...process.env, PATH: `${bin}:${process.env.PATH ?? ""}`, ...env },
  });
}

const VULNERABLE = JSON.stringify({ "old@1.0.0": ["GHSA-old"], "new@2.0.0": ["GHSA-new"], "moved@1.1.0": ["GHSA-moved"], "moved@1.0.0": ["GHSA-moved"] });

describe("the osv-scanner gate on a pull request", () => {
  it("warns, and passes, when every advisory is on a package the base already ships", () => {
    const repo = repository({ "package-lock.json": { old: "1.0.0" } }, { "package-lock.json": { old: "1.0.0", safe: "3.0.0" } });
    const result = gate(repo, ["--base", "HEAD^1"], { VULNERABLE });
    expect(result.status, result.stdout + result.stderr).toBe(0);
    expect(result.stdout).toContain("::warning::");
    expect(result.stdout).toContain("old@1.0.0 GHSA-old");
    expect(result.stdout).not.toContain("::error::");
  });

  it.each([
    ["adds a vulnerable package", { old: "1.0.0", new: "2.0.0" }, "new@2.0.0 GHSA-new"],
    ["moves a package to a version with the same advisory", { old: "1.0.0", moved: "1.1.0" }, "moved@1.1.0 GHSA-moved"],
  ])("fails when the change %s", (_, headPackages, expected) => {
    const repo = repository({ "package-lock.json": { old: "1.0.0", moved: "1.0.0" } }, { "package-lock.json": headPackages });
    const result = gate(repo, ["--base", "HEAD^1"], { VULNERABLE });
    expect(result.status).toBe(1);
    expect(result.stdout).toContain(`::error::Advisory: package-lock.json: npm ${expected}`);
    expect(result.stdout).not.toContain("::error::Advisory: package-lock.json: npm old@1.0.0");
  });

  it("fails on an advisory in a lockfile the base does not have", () => {
    const repo = repository({ "package-lock.json": { old: "1.0.0" } }, { "tools/package-lock.json": { old: "1.0.0" } });
    const result = gate(repo, ["--base", "HEAD^1"], { VULNERABLE });
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("::error::Advisory: tools/package-lock.json: npm old@1.0.0 GHSA-old");
  });

  it("fails when the base revision is not in the clone", () => {
    const repo = repository({ "package-lock.json": { old: "1.0.0" } }, { "package-lock.json": { old: "1.0.0" } });
    expect(gate(repo, ["--base", "1234567890abcdef1234567890abcdef12345678"], { VULNERABLE }).status).toBe(1);
  });
});

describe("the osv-scanner gate without a base", () => {
  it("fails on an advisory the base already shipped", () => {
    const repo = repository({ "package-lock.json": { old: "1.0.0" } }, { "package-lock.json": { old: "1.0.0" } });
    const result = gate(repo, [], { VULNERABLE });
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("::error::Advisory: package-lock.json: npm old@1.0.0 GHSA-old");
  });

  it("passes with no advisories", () => {
    const repo = repository({ "package-lock.json": { safe: "1.0.0" } }, { "package-lock.json": { safe: "1.0.0" } });
    expect(gate(repo, [], { VULNERABLE }).status).toBe(0);
  });
});

describe("a scanner error", () => {
  it.each([[[]], [["--base", "HEAD^1"]]])("rejects incomplete scanner reports: %j", (args) => {
    const repo = repository({ "package-lock.json": { old: "1.0.0" } }, { "package-lock.json": { old: "1.0.0" } });
    const result = gate(repo, args, { SCANNER_REPORT: '{"results":[{}]}', SCANNER_STATUS: "0" });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("::error::osv-scanner report has invalid source.path");
  });

  it.each([[[]], [["--base", "HEAD^1"]]])("rejects invalid scanner reports: %j", (args) => {
    const repo = repository({ "package-lock.json": { old: "1.0.0" } }, { "package-lock.json": { old: "1.0.0" } });
    for (const [report, status] of [["", "0"], ["", "1"], ["invalid", "0"], ["null", "1"], ["[]", "0"], ["{}", "1"]] as const) {
      const result = gate(repo, args, { SCANNER_REPORT: report, SCANNER_STATUS: status });
      expect(result.status, result.stdout + result.stderr).toBe(1);
      expect(result.stderr).toContain("::error::");
    }
  });

  it.each([[[]], [["--base", "HEAD^1"]]])("fails the gate with the scanner's exit code: %j", (args) => {
    const repo = repository({ "package-lock.json": { old: "1.0.0" } }, { "package-lock.json": { old: "1.0.0" } });
    expect(gate(repo, args, { SCANNER_EXIT: "128" }).status).toBe(128);
  });
});
