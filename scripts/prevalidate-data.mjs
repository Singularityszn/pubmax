#!/usr/bin/env node

// Runs the bundled-data builders before validate-data. A git checkout already
// carries the committed shards. `npm run verify` and the no-mistakes Test step
// set PUBMAX_VERIFY_COMMITTED_DATA=1 to validate those artifacts without rebuilding.
// This prevents generator changes from silently replacing the data under review.

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { environmentDataRevision } from "../lib/dataRevision.mjs";

const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
const buildEnv = { ...process.env };
if (buildEnv.SOURCE_DATE_EPOCH === undefined) {
  try {
    const manifest = JSON.parse(readFileSync("public/data/uk_prices/manifest.json", "utf8"));
    if (manifest.sourceDateEpoch !== undefined) {
      buildEnv.SOURCE_DATE_EPOCH = String(manifest.sourceDateEpoch);
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}
if (!environmentDataRevision(buildEnv)) {
  try {
    const manifest = JSON.parse(readFileSync("public/data/venues_slim.manifest.json", "utf8"));
    if (typeof manifest.revision === "string" && manifest.revision.trim()) {
      buildEnv.DEPLOYMENT_VERSION = manifest.revision;
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

function runBuild(script) {
  const result = spawnSync(npmCmd, ["run", script], {
    stdio: "inherit",
    env: buildEnv,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

if (process.env.PUBMAX_VERIFY_COMMITTED_DATA === "1") {
  console.log(
    "SKIP prevalidate-data: PUBMAX_VERIFY_COMMITTED_DATA=1 (validate committed bundled data)",
  );
  process.exit(0);
}

for (const script of [
  "build:places-enrichment",
  "build:slim",
  "build:city-slim",
  "build:map-search",
  "build:pubmaxxing-seed",
  "build:uk-base",
]) {
  runBuild(script);
}
