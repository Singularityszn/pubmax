#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { availableParallelism, loadavg, totalmem } from "node:os";
import { basename, resolve } from "node:path";

import {
  untrackedBundledData,
  trackedBundledDataIsClean,
} from "./lib/committedBundledDataPaths.mjs";

const [, , command, ...args] = process.argv;

if (!command) {
  console.error("Usage: node scripts/run-with-restored-bundled-data.mjs <command> [args...]");
  process.exit(2);
}

const executable = process.platform === "win32" && command === "npm" ? "npm.cmd" : command;

// Only the mapped verifier has this keyless contract. Other payloads retain
// their existing environment, including full verification and data builders.
const mappedVerifier = /^(?:node|node\.exe)$/.test(basename(command))
  && args[0] !== undefined
  && resolve(args[0]) === resolve("scripts/verify-changed.mjs");

// Next and Vite can reload these after process environment filtering. Refuse
// that context rather than touching private files or bypassing their loaders.
const projectEnvFiles = [
  ".env", ".env.local",
  ".env.development", ".env.development.local",
  ".env.test", ".env.test.local",
  ".env.production", ".env.production.local",
];
if (mappedVerifier) {
  const unsafeFile = projectEnvFiles.find(name => existsSync(resolve(name)));
  if (unsafeFile) {
    console.error(`Mapped verification refuses project environment file ${unsafeFile}. Use a checkout without standard project env files.`);
    process.exit(2);
  }
}

function mappedVerificationEnvironment() {
  // Runtime locations and the documented verifier/harness controls only.
  // An allowlist also excludes new provider credentials without naming them.
  const names = [
    "PATH", "Path", "HOME", "USERPROFILE", "HOMEDRIVE", "HOMEPATH",
    "TMPDIR", "TMP", "TEMP", "SystemRoot", "SYSTEMROOT", "WINDIR", "COMSPEC", "PATHEXT",
    "LANG", "LC_ALL", "LC_CTYPE", "TZ", "TERM", "NO_COLOR", "FORCE_COLOR", "CI", "GITHUB_ACTIONS",
    "DEPLOYMENT_VERSION", "PUBMAX_VERIFY_COMMITTED_DATA", "PUBMAX_VERIFY_BASE",
    "PUBMAX_PG_MAX_CLUSTERS", "PUBMAX_RLS_NO_PG", "PUBMAX_RLS_ALLOW_SKIP",
  ];
  const env = Object.fromEntries(names.flatMap(name => process.env[name] === undefined ? [] : [[name, process.env[name]]]));
  // Bound mapped verification at its actual spawn, independently of the
  // coding parent's login profile. Preserve smaller heaps, cap larger ones,
  // and never forward arbitrary preloads or env-file options.
  const options = ((process.env.NODE_OPTIONS ?? "").match(/(?:[^ "]+|"(?:\\[\s\S]|[^"\\])*")+/g) ?? [])
    .map(option => option.replace(/"((?:\\[\s\S]|[^"\\])*)"/g,
      (_, quoted) => quoted.replace(/\\([\s\S])/g, "$1")));
  let inheritedHeap = 2048;
  for (const option of options) {
    const match = /^--max[-_]old[-_]space[-_]size=(\+?\d+)$/.exec(option);
    if (match) inheritedHeap = Number(match[1]) || 2048;
  }
  const heap = Math.min(inheritedHeap, 2048);
  env.NODE_OPTIONS = `--max-old-space-size=${heap}`;
  // One worker for each 16 GB of memory, up to the four in vitest.config.mts.
  // This overrides the command line. A smaller inherited request is kept.
  const memoryLimit = Math.max(1, Math.min(4, Math.floor(totalmem() / 16 / 1024 ** 3)));
  const busyMac = process.platform === "darwin" && !env.CI && !env.GITHUB_ACTIONS
    && loadavg()[0] >= 2 * availableParallelism();
  const workers = busyMac ? 1 : memoryLimit;
  if (busyMac && memoryLimit > 1) console.log("[verify:changed] High system load. Vitest will use one worker.");
  const requested = Number(process.env.VITEST_MAX_WORKERS);
  env.VITEST_MAX_WORKERS = String(requested >= 1 ? Math.min(Math.floor(requested), workers) : workers);
  return env;
}

const untrackedBefore = untrackedBundledData();
if (!untrackedBefore || !trackedBundledDataIsClean()) {
  console.error("Refusing verification: tracked bundled data has changes or cannot be checked.");
  process.exit(1);
}

const result = spawnSync(executable, args, {
  cwd: process.cwd(),
  env: mappedVerifier ? mappedVerificationEnvironment() : { ...process.env, ANTHROPIC_API_KEY: "" },
  stdio: "inherit",
});

const untrackedAfter = untrackedBundledData();
if (!untrackedAfter || !trackedBundledDataIsClean()) {
  console.error("Verification stopped: tracked bundled data changed or cannot be checked. Files were left in place.");
  process.exit(1);
}
if ([...untrackedAfter].some((file) => !untrackedBefore.has(file))) {
  console.error("New untracked bundled data was preserved for inspection.");
  process.exit(1);
}

if (result.error) {
  console.error(result.error.message);
  process.exit(1);
}
if (result.signal) {
  console.error(`Wrapped command ended with ${result.signal}.`);
  process.exit(1);
}
process.exit(result.status ?? 1);
