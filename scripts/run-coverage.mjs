#!/usr/bin/env node
/**
 * Entry point for `npm run coverage`.
 *
 * `--without-postgres` excludes every suite in scripts/rls/postgresSuites.mjs.
 * The CI unit shards install no cluster, and `npm run verify` runs those
 * suites once in `npm run test:rls`, so neither runs them here.
 */
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { POSTGRES_BACKED_SUITES } from "./rls/postgresSuites.mjs";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const WITHOUT_POSTGRES = "--without-postgres";

const args = process.argv.slice(2).flatMap((arg) =>
  arg === WITHOUT_POSTGRES ? POSTGRES_BACKED_SUITES.flatMap((suite) => ["--exclude", suite]) : [arg],
);
const result = spawnSync(join(REPO_ROOT, "node_modules/.bin/vitest"), ["run", "--coverage", "--maxWorkers=4", ...args], {
  cwd: REPO_ROOT,
  stdio: "inherit",
});
process.exit(result.status ?? 1);
