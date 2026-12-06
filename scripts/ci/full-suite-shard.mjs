#!/usr/bin/env node
// BALANCED FULL-SUITE SHARDS (docs/CI_RUNBOOK.md, "Timeouts and job shape").
//
// Playwright's `--shard` cuts the chromium project into equal test COUNTS, so
// the nightly's slow specs piled into a few of the eight shards and those hit
// the 45-minute ceiling. This prints the spec files one shard runs, chosen by
// measured time from full-suite-durations.json with the layout shards' rule
// (longest spec first, each to the lightest shard). A spec the durations list
// does not know weighs the list's median.
//
// Usage: node scripts/ci/full-suite-shard.mjs <index> <count> <list.json>
// <list.json> is `playwright test --list --project=chromium --reporter=json`.
// Every shard reads the same list, so the shards agree on the split and each
// spec runs exactly once. It exits non-zero rather than print an empty shard,
// because Playwright given no file filter runs every spec it knows.

import { readFileSync } from "node:fs";

import { balancedShard } from "./vitestShardBalance.mjs";

const [index, count, listPath] = process.argv.slice(2);
const { files: durations } = JSON.parse(readFileSync(new URL("./full-suite-durations.json", import.meta.url), "utf8"));
const { suites = [] } = JSON.parse(readFileSync(listPath, "utf8"));

// The list names each spec relative to the Playwright testDir, e2e/.
const specs = [...new Set(suites.map((suite) => `e2e/${suite.file}`))].sort();
const shard = balancedShard(specs, (spec) => spec, durations, Number(index), Number(count));
if (shard.length === 0) {
  console.error(`full-suite-shard: shard ${index}/${count} of ${specs.length} spec(s) is empty`);
  process.exit(1);
}
console.log(shard.join(" "));
