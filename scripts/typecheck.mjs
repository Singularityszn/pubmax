#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import path from "node:path";

import { writeDistTsconfig } from "./lib/buildTsconfig.mjs";

const projectRoot = process.cwd();
const distDir = process.env.NEXT_DIST_DIR || ".next";
const isDefaultDistDir = path.resolve(projectRoot, distDir) === path.resolve(projectRoot, ".next");
const project = isDefaultDistDir ? [] : ["-p", writeDistTsconfig(projectRoot, distDir, "tsconfig.json")];
const result = spawnSync(
  process.execPath,
  ["node_modules/@typescript/native/lib/tsc.js", "--noEmit", ...project, ...process.argv.slice(2)],
  { stdio: "inherit" },
);
process.exit(result.status ?? 1);
