#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { constants } from "node:os";
import path from "node:path";

import { writeDistTsconfig } from "./lib/buildTsconfig.mjs";

const projectRoot = process.cwd();
const distDir = process.env.NEXT_DIST_DIR || ".next";
const isDefaultDistDir = path.resolve(projectRoot, distDir) === path.resolve(projectRoot, ".next");
const args = process.argv.slice(2);
const appOnly = args[0] === "--app";
if (appOnly) args.shift();
const project = isDefaultDistDir && !appOnly
  ? []
  : ["-p", writeDistTsconfig(projectRoot, distDir, appOnly ? "tsconfig.build.json" : "tsconfig.json"), "--incremental", "false"];
const result = spawnSync(
  process.execPath,
  ["node_modules/@typescript/native/lib/tsc.js", "--noEmit", ...project, ...args],
  { stdio: "inherit" },
);
if (result.error) {
  console.error(`[typecheck] tsc did not start: ${result.error.message}`);
  process.exit(1);
}
if (result.signal) {
  console.error(`[typecheck] tsc was stopped by ${result.signal}.`);
  process.exit(128 + (constants.signals[result.signal] ?? 0));
}
process.exit(result.status ?? 1);
