import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { PERFORMANCE_BUDGETS } from "@/lib/performanceBudgets";
import {
  PERF_AB_ARMS,
  PERF_AB_BREACH_FILE,
  PERF_AB_JOB_WALL_MS,
  abMeasuringDeadlineMs,
  abNoiseFloor,
  abRouteFitsDeadline,
  abUploadReserveMs,
  abHandoverForBreaches,
  abNavigationsForRoute,
  abSamplesPerArm,
  abWorkUnitsForRoute,
  compareArms,
  formatAbReport,
  formatAbTable,
  formatAbVerdictLines,
  selectAbBreaches,
  type AbBreach,
  type AbRoutePair,
  type AbRoutePlan,
} from "@/lib/performanceAbEvidence";
import { defined } from "@/__tests__/helpers/defined";

// THE INSTRUMENT THAT TELLS A RED ROUTE APART FROM A SLOW BOX.
//
// The measuring runs in a browser (e2e/performance-budget-ab.spec.ts). The
// ARITHMETIC and the verdict live in the pure module beside the budgets, so
// they are pinned here with no browser and no build, the same reason
// resolveCountBoundary and medianSitsOnTheLine live there.
//
// Nothing in this file gates anything. The ceilings stay the law and the breach
// list still fails the build: this only answers the second question an author
// asks when a route goes red, which is whether the branch made it slower or the
// box did.

const method = { ...PERFORMANCE_BUDGETS.method, sampleSpreadWarnPct: 12 };

const pair = (over: Partial<AbRoutePair> = {}): AbRoutePair => ({
  path: "/messages",
  metric: "lcpMs",
  budget: 572,
  sweepMeasured: 888,
  branch: [880, 888, 896],
  base: [870, 875, 884],
  plannedSamples: 3,
  ...over,
});

describe("compareArms", () => {
  it("never exonerates a real regression because the METRIC floor outsizes the ceiling", () => {
    // The branch adds 220 ms of LCP on /crawls, whose whole ceiling is 300. The
    // uncapped 250 ms lcpMs floor read that as NOT SLOWER THAN BASE and then
    // named it runner drift, which is the phrase the standing law uses to
    // re-run a red check: the instrument exonerating the branch it convicted.
    const [row] = compareArms(
      [
        pair({
          budget: 300,
          sweepMeasured: 520,
          branch: [520, 520, 520],
          base: [300, 300, 300],
        }),
      ],
      method,
    );
    expect(defined(row).deltaPct).toBe(73);
    expect(abNoiseFloor("lcpMs", method, 300)).toBeLessThan(
      method.sampleSpreadFloors.lcpMs,
    );
    expect(defined(row).verdict).toBe("BRANCH SLOWER");
    expect(defined(row).runnerDrift).toBe(false);
    expect(formatAbVerdictLines([defined(row)]).join("\n")).not.toContain("runner drift");
  });

  it("says what backed each median on every row, whatever the verdict", () => {
    const rows = compareArms(
      [pair(), pair({ path: "/crawls", branch: [Number.NaN, Number.NaN, 340] })],
      method,
    );
    expect(formatAbTable(rows)).toContain("3/3 vs 3/3");
    expect(formatAbTable(rows)).toContain("1/3 vs 3/3");
    expect(formatAbVerdictLines(rows)[1]).toContain("from 1 of 3 samples");
  });
});

describe("what the A/B spends", () => {
  const quiet: AbRoutePlan = { path: "/messages" };
  const routeReadyMs = 120_000;
  const deadline = (elapsedMs = 0, jobWallMs: number = PERF_AB_JOB_WALL_MS) =>
    abMeasuringDeadlineMs({ elapsedMs, method, routeReadyTimeoutMs: routeReadyMs, jobWallMs });

  it("still charges that redirect the CLOCK, so it cannot blind the admission check", () => {
    // Six requests take real seconds. Priced at nothing the run kept no pace at
    // all, and the route after a redirect was admitted however little time
    // remained, which skips never begin what cannot finish.
    const redirect: AbRoutePlan = { path: "/onboarding", redirectsTo: "/" };
    expect(abWorkUnitsForRoute(redirect, method)).toBe(
      PERF_AB_ARMS * abSamplesPerArm(redirect, method),
    );
    expect(abWorkUnitsForRoute(redirect, method)).toBeGreaterThan(0);
    // A page route pays for its warm-ups too, so its clock cost is its
    // navigation cost.
    expect(abWorkUnitsForRoute(quiet, method)).toBe(abNavigationsForRoute(quiet, method));
  });

  it("yields no measuring at all once the wall is spent, never a negative deadline", () => {
    expect(deadline(PERF_AB_JOB_WALL_MS)).toBe(0);
    expect(deadline(PERF_AB_JOB_WALL_MS * 2)).toBe(0);
    // And with nothing left, no route is ever admitted.
    expect(
      abRouteFitsDeadline({
        workUnits: 8,
        remainingMs: deadline(PERF_AB_JOB_WALL_MS),
        observedMsPerWorkUnit: null,
      }),
    ).toBe(false);
  });
});

describe("selectAbBreaches", () => {
  const plan = (path: string, noisy = false): AbRoutePlan =>
    noisy
      ? {
          path,
          noisy: { metrics: ["lcpMs"], measuredSpreadPct: 51, why: "recorded wide on this rig" },
        }
      : { path };

  const breach = (over: Partial<AbBreach> = {}): AbBreach => ({
    path: "/messages",
    metric: "lcpMs",
    measured: 600,
    budget: 500,
    ...over,
  });

  it("fits a cheaper route the budget still has room for after an expensive one is skipped", () => {
    const marked = plan("/crawls", true);
    const quiet = plan("/messages");
    const selection = selectAbBreaches(
      [
        breach({ path: "/crawls", measured: 900, budget: 500 }),
        breach({ path: "/messages", measured: 600, budget: 500 }),
      ],
      [marked, quiet],
      method,
      abNavigationsForRoute(quiet, method),
    );
    expect(selection.unreached).toEqual(["/crawls"]);
    expect(selection.breaches.map((entry) => entry.path)).toEqual(["/messages"]);
  });
});

describe("formatAbReport", () => {
  const selection = selectAbBreaches(
    [
      { path: "/messages", metric: "lcpMs", measured: 888, budget: 572 },
      { path: "/crawls", metric: "lcpMs", measured: 700, budget: 500 },
      { path: "/today", metric: "lcpMs", measured: 600, budget: 500 },
    ],
    [{ path: "/messages" }, { path: "/crawls" }, { path: "/today" }],
    method,
  );

  const report = (
    routesMeasured: number,
    routesSelected: number,
    deadlineNotStarted: string[] = [],
  ) =>
    formatAbReport({
      branchOrigin: "http://localhost:3500",
      baseOrigin: "http://localhost:3501",
      head: "abc123",
      selection,
      rows: compareArms([pair()], method),
      routesMeasured,
      routesSelected,
      navigationsSpent: 16,
      deadlineNotStarted,
      deadlineMs: 600_000,
    });

  it("says a run with no job wall measured unbounded, rather than naming a deadline", () => {
    // Run by hand, nothing is racing a wall. A report that names a deadline
    // nobody set describes a run that did not happen.
    const unbounded = formatAbReport({
      branchOrigin: "http://localhost:3500",
      baseOrigin: "http://localhost:3501",
      head: "abc123",
      selection,
      rows: compareArms([pair()], method),
      routesMeasured: 3,
      routesSelected: 3,
      navigationsSpent: 24,
    });
    expect(unbounded).toContain("No job wall was handed over");
    expect(unbounded).not.toContain("DEADLINE");
    expect(report(3, 3)).not.toContain("No job wall was handed over");
  });
});

describe("the handover between the sweep and the A/B", () => {
  const root = process.cwd();
  const breachFile = path.join(root, PERF_AB_BREACH_FILE);

  /** The script, stopped early: it refuses to compare without a branch build on disk. */
  function runPerfAb(over: Record<string, string> = {}): string {
    return execFileSync("node", ["scripts/perf-ab.mjs"], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, PW_NEXT_DIST_DIR: ".next-perf-ab-absent", ...over },
    });
  }

  function withBreachList(body: () => void): void {
    const saved = existsSync(breachFile) ? readFileSync(breachFile, "utf8") : null;
    try {
      const handover = abHandoverForBreaches(
        [{ path: "/messages", metric: "lcpMs", measured: 888, budget: 572 }],
        "abc123",
      );
      mkdirSync(path.dirname(breachFile), { recursive: true });
      writeFileSync(breachFile, `${JSON.stringify(handover, null, 2)}\n`);
      body();
    } finally {
      if (saved === null) rmSync(breachFile, { force: true });
      else writeFileSync(breachFile, saved);
    }
  }

  it("keeps the upload's share of the wall back from the script, not just from the module", () => {
    // The script mirrors `abUploadReserveMs` because a plain Node script cannot
    // import it, so the two are held together here by behaviour: a wall with
    // less than the module's reserve left must stop the script, and a wall with
    // more than it must not.
    const wallMs = 110_000;
    const reserve = abUploadReserveMs(wallMs);
    const startedWith = (wallLeftMs: number) => String(Date.now() - (wallMs - wallLeftMs));
    withBreachList(() => {
      // A hair under the module's reserve: the script must stop, so its own
      // reserve cannot be smaller than the module's.
      const spent = runPerfAb({
        PUBMAX_PERF_AB_JOB_WALL_MS: String(wallMs),
        PUBMAX_PERF_AB_JOB_STARTED_MS: startedWith(reserve - 1),
      });
      expect(spent).toContain("only the upload's share left");

      // Well over it: the script must carry on, so its own reserve cannot be
      // larger than the module's either. The margin is thirty seconds because a
      // cold Node start must never be what decides this assertion.
      const roomLeft = runPerfAb({
        PUBMAX_PERF_AB_JOB_WALL_MS: String(wallMs),
        PUBMAX_PERF_AB_JOB_STARTED_MS: startedWith(reserve + 30_000),
      });
      expect(roomLeft).not.toContain("only the upload's share left");
      expect(roomLeft).toContain("the branch build is not on disk");
    });
  });
});
