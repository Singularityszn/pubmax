#!/usr/bin/env node
// THE OSV-SCANNER GATE (docs/CI_RUNBOOK.md, "Security CI is blocking").
//
//   node scripts/ci/osv-gate.mjs              every advisory fails
//   node scripts/ci/osv-gate.mjs --base <rev> only advisories the change adds fail
//
// A new advisory on a package main already ships once turned every open pull
// request red until main moved. With --base (pull requests), the gate scans the
// same lockfiles as <rev> holds them, and a finding fails only when its
// lockfile, package, version and advisory are not in that scan: a package the
// change adds or moves to another version. Every other finding is a warning.
// A push to main, the weekly run and a dispatch pass no --base, so a new
// advisory still fails there. A scanner error fails the gate in both modes.

import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const MAX_OUTPUT = 256 * 1024 * 1024;

/** Runs a recursive osv-scanner over `root`; exits like the scanner on an error. */
function scan(root) {
  const result = spawnSync("osv-scanner", ["scan", "source", "--recursive", "--format", "json", "."], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: MAX_OUTPUT,
    stdio: ["ignore", "pipe", "inherit"],
  });
  if (result.error) throw result.error;
  if (result.status === 0 || result.status === 1) {
    let report;
    try {
      report = JSON.parse(result.stdout);
      if (!report || typeof report !== "object" || Array.isArray(report)) throw new Error("Invalid report");
    } catch {
      console.error(`::error::osv-scanner returned an invalid JSON report while scanning ${root}.`);
      process.exit(1);
    }
    const rows = findings(report, root);
    if (result.status === 1 && rows.length === 0) {
      console.error(`::error::osv-scanner reported vulnerabilities without findings while scanning ${root}.`);
      process.exit(1);
    }
    return rows;
  }
  console.error(`::error::osv-scanner failed with exit code ${result.status} while scanning ${root}.`);
  process.exit(result.status ?? 1);
}

/** One row per (lockfile, package, version, advisory), with the lockfile path relative to `root`. */
function findings(report, root) {
  const rows = [];
  const requireField = (valid, field) => {
    if (!valid) {
      console.error(`::error::osv-scanner report has invalid ${field} while scanning ${root}.`);
      process.exit(1);
    }
  };
  requireField(Array.isArray(report.results), "results");
  for (const result of report.results) {
    requireField(typeof result?.source?.path === "string", "source.path");
    requireField(Array.isArray(result.packages), "packages");
    const lockfile = path.relative(root, path.resolve(root, result.source.path));
    for (const entry of result.packages) {
      for (const field of ["name", "version", "ecosystem"]) {
        requireField(typeof entry?.package?.[field] === "string", `package.${field}`);
      }
      requireField(Array.isArray(entry.vulnerabilities), "vulnerabilities");
      const { name, version, ecosystem } = entry.package;
      for (const vulnerability of entry.vulnerabilities) {
        requireField(typeof vulnerability?.id === "string", "vulnerability.id");
        rows.push({ lockfile, ecosystem, name, version, id: vulnerability.id });
      }
    }
  }
  return rows;
}

const keyOf = (row) => [row.lockfile, row.ecosystem, row.name, row.version, row.id].join("\t");
const label = (row) => `${row.lockfile}: ${row.ecosystem} ${row.name}@${row.version} ${row.id}`;

/** The base revision's copy of each lockfile, scanned in a scratch tree. */
function baseFindings(base, lockfiles) {
  const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "osv-gate-base-")));
  try {
    let copied = 0;
    for (const lockfile of lockfiles) {
      const shown = spawnSync("git", ["show", `${base}:${lockfile}`], { maxBuffer: MAX_OUTPUT });
      if (shown.status !== 0) continue;
      const target = path.join(scratch, lockfile);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, shown.stdout);
      copied += 1;
    }
    return copied === 0 ? [] : scan(scratch);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

const args = process.argv.slice(2);
const baseAt = args.indexOf("--base");
const base = baseAt === -1 ? undefined : args[baseAt + 1];
if (baseAt !== -1 && !base) {
  console.error("usage: node scripts/ci/osv-gate.mjs [--base <rev>]");
  process.exit(2);
}
if (base !== undefined && spawnSync("git", ["rev-parse", "--verify", "--quiet", `${base}^{commit}`]).status !== 0) {
  console.error(`::error::The base revision ${base} is not in this clone, so the gate cannot tell a new advisory from an old one.`);
  process.exit(1);
}

const root = realpathSync(process.cwd());
const head = scan(root);
if (head.length === 0) {
  console.log("osv-scanner: no advisories.");
  process.exit(0);
}

const known = base === undefined
  ? new Set()
  : new Set(baseFindings(base, [...new Set(head.map((row) => row.lockfile))]).map(keyOf));
const added = head.filter((row) => !known.has(keyOf(row)));
for (const row of head.filter((entry) => known.has(keyOf(entry)))) {
  console.log(`::warning::Advisory already on ${base}, not added by this change: ${label(row)}`);
}
for (const row of added) console.log(`::error::Advisory: ${label(row)}`);
if (added.length > 0) {
  const scope = base === undefined ? "" : ` that this change adds or changes`;
  console.log(`osv-scanner: ${added.length} advisory finding(s)${scope}.`);
  process.exit(1);
}
console.log(`osv-scanner: ${head.length} advisory finding(s), all already on ${base}.`);
