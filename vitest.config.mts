import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { relative } from "node:path";
import { defineConfig } from "vitest/config";
import { BaseSequencer, type TestSpecification } from "vitest/node";
import { fileURLToPath } from "url";

import { MAPLIBRE_VERSION } from "./lib/maplibreVendor.mjs";
import { TIMEZONE_SUITES } from "./lib/timezoneSuiteFence.mjs";
import { balancedShard, type ShardDurations } from "./scripts/ci/vitestShardBalance.mjs";
import { POSTGRES_BACKED_SUITES } from "./scripts/rls/postgresSuites.mjs";

// BALANCED SHARDS. `--shard=N/3` in CI cut the file list by a hash of each
// path into equal counts, and one shard held twice the time of another. This
// sequencer gives each shard the same measured time from
// scripts/ci/vitest-shard-durations.json (docs/CI_RUNBOOK.md, "Unit test
// shards"). Without `--shard` it is never asked, so a local run is unchanged.
const SHARD_DURATIONS = (
  JSON.parse(readFileSync(new URL("./scripts/ci/vitest-shard-durations.json", import.meta.url), "utf8")) as {
    files: ShardDurations;
  }
).files;

// Keep assignments identical even if a runner overrides its local worker count.
const UNIT_WORKERS = 4;

class DurationBalancedSequencer extends BaseSequencer {
  override async shard(files: TestSpecification[]): Promise<TestSpecification[]> {
    const { root, shard } = this.ctx.config;
    if (!shard) return files;
    // A publication suite runs alone. Its elapsed time occupies all worker slots.
    const weights = { ...SHARD_DURATIONS };
    for (const { file } of PUBLICATION_SUITES) {
      const duration = weights[file];
      if (duration !== undefined) weights[file] = duration * UNIT_WORKERS;
    }
    return balancedShard(files, (spec) => relative(root, spec.moduleId), weights, shard.index, shard.count);
  }
}

const PUBLICATION_SUITES = [
  { name: "publication-replay", file: "__tests__/recordLaterPublications.test.ts" },
  { name: "publication-reconciliation", file: "__tests__/siteHarvestReconciliation.test.ts" },
];

// A PostgreSQL suite owns a cluster and its child processes, and it is not
// proved on threads. A time zone suite sets TZ, which a thread cannot change.
const PROCESS_SUITES = [...POSTGRES_BACKED_SUITES, ...TIMEZONE_SUITES];

// One fresh key per Vitest invocation, serialized through test.env to every
// worker. This keeps production-mode unit tests realistic without weakening
// application policy or placing secret material in npm commands / process argv.
const VITEST_PLAN_SIGNING_SECRET = randomBytes(32).toString("base64url");

// Node environment: we test pure functions (venues, curation) and the API route
// handler by calling it directly — no DOM needed. "@/..." resolves to repo root,
// matching tsconfig paths.
export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL(".", import.meta.url)) },
  },
  test: {
    environment: "node",
    env: {
      PLAN_IDEMPOTENCY_SECRET: VITEST_PLAN_SIGNING_SECRET,
      // next.config.mjs inlines this for the browser.
      NEXT_PUBLIC_MAPLIBRE_VERSION: MAPLIBRE_VERSION,
    },
    // Strips Vercel deployment env vars (VERCEL_ENV, VERCEL) so build-pipeline
    // test runs don't masquerade as production runtimes — see vitest.setup.ts.
    setupFiles: ["./vitest.setup.ts"],
    // In order: the detail index reads the places enrichment.
    globalSetup: ["./__tests__/helpers/preparePlacesEnrichment.ts", "./__tests__/helpers/prepareVenueDetailIndex.ts"],
    // Rebuilding the published dataset and hashing its full history compete
    // for CPU and disk. Run each on its assigned shard after the parallel files,
    // keeping one coverage report and the same per-test time limit.
    // WORKER THREADS. A thread starts faster than a process, and start-up is
    // about 40% of this suite (docs/CI_RUNBOOK.md, "Unit test shards").
    // PROCESS_SUITES keep one process per file.
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          pool: "threads",
          include: [
            "__tests__/**/*.test.{ts,tsx}",
            ...[...PUBLICATION_SUITES.map(({ file }) => file), ...PROCESS_SUITES].map((file) => `!${file}`),
          ],
        },
      },
      { extends: true, test: { name: "process", pool: "forks", include: [...TIMEZONE_SUITES] } },
      {
        extends: true,
        test: {
          name: "postgres",
          pool: "forks",
          include: [...POSTGRES_BACKED_SUITES],
          globalSetup: ["./__tests__/helpers/preparePostgres.ts"],
        },
      },
      ...PUBLICATION_SUITES.map(({ name, file }, index) => ({
        extends: true as const,
        test: { name, include: [file], sequence: { groupOrder: index + 1 } },
      })),
    ],
    sequence: { sequencer: DurationBalancedSequencer },
    // v8 coverage instrumentation plus concurrent agent worktrees can starve
    // repository-wide scans and subprocess validation past the default 5s.
    // Keep a bounded 60s ceiling so those real assertions remain deterministic
    // without turning a genuine hang into an unbounded release wait.
    testTimeout: 60000,
    // A poll waits for an event on a loaded host, such as a second backend
    // reaching a lock wait. Vitest's 1s default fails before the event. 10s
    // stays under the harness's 15s lock and idle-in-transaction timeouts.
    expect: { poll: { timeout: 10_000 } },
    // A cluster boot plus a migration chain is a hook, not a test, and vitest's
    // default hook ceiling is 10s. 180s is the same ceiling every Postgres-
    // backed suite declares on its own beforeAll.
    hookTimeout: 180000,
    // BOUNDED FILE PARALLELISM. Unbounded workers ran 28 throwaway PostgreSQL
    // clusters at once against a macOS default of `kern.sysv.shmmni = 32`, and
    // the same commit on the same machine then exited 1 on a cold run and 0 on
    // a warm one - the flake the 5 September 2026 reviews both landed on. Four
    // is the `--maxWorkers=4` path `npm run coverage` already passes on, so
    // `npm test` and the coverage gate now run the same way; the host-wide
    // cluster budget in scripts/rls/postgresHost.mjs is the second line,
    // because two worktrees can run this suite at once.
    maxWorkers: UNIT_WORKERS,
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary"],
      // Score the business logic (pure libs) and the API route handlers — the
      // surfaces where a regression actually breaks the app. UI components are
      // excluded; they're covered by the Playwright E2E suite instead.
      include: ["lib/**", "app/api/**"],
      exclude: ["**/*.d.ts", "**/*.d.mts", "**/*.md"],
      // Regression gate, not a target. Thresholds sit ~2% under the measured
      // numbers so CI stays green today (2026-09-06, full suite, 1464 files:
      // statements 81.35%, branches 74.62%, functions 85.57%, lines 85.08% —
      // up from 72.86/-/78.82/75.86 measured 2026-07-09, whose floors of
      // 71/-/77/74 had drifted 8 to 11 points below the real figures and so
      // would have passed a large regression without a word).
      // BRANCHES is scored from this wave on: it was the one metric with no
      // floor at all, which is where an untested error path hides.
      // RATCHET RULE: thresholds only ever rise; re-floor them after each wave
      // that lands fully-tested pure libs. The point is to PREVENT a drop.
      thresholds: {
        statements: 79,
        branches: 72,
        functions: 83,
        lines: 83,
      },
    },
  },
});
