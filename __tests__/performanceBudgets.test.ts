import { describe, expect, it } from "vitest";

import {
  BUDGET_METRICS,
  PERFORMANCE_BUDGETS,
  bankableRatchetCandidates,
  findBudgetBreaches,
  findRatchetCandidates,
  formatBreachTable,
  formatUnmeasuredTable,
  judgeBudgets,
  median,
  medianSitsOnTheLine,
  routeNeedsMoreEvidence,
  samplesDisagree,
  type BudgetMethod,
  type RouteBudget,
  type RouteMeasurement,
  type SampleRow,
  formatBudgetHeadroomMarkdown,
} from "@/lib/performanceBudgets";
import { defined } from "@/__tests__/helpers/defined";

// The budget's own fence. The measuring runs in a browser (e2e/performance
// -budget.spec.ts), so the RULES are pinned here where they cost nothing:
// a budget that is missing, unreadable or silently unenforced is the same as
// no budget at all, and that is the failure this file exists to catch.

const route = (over: Partial<RouteBudget> = {}): RouteBudget => ({
  path: "/x",
  readySelector: "main",
  why: "because",
  serverRenderMs: 100,
  jsDecodedKB: 1000,
  requests: 50,
  lcpMs: 2000,
  ...over,
});

const measurement = (over: Partial<RouteMeasurement> = {}): RouteMeasurement => ({
  serverRenderMs: 10,
  jsDecodedKB: 100,
  requests: 5,
  lcpMs: 200,
  ...over,
});

describe("perf/route-budgets.json", () => {
  it("budgets the routes the product is judged on", () => {
    const paths = PERFORMANCE_BUDGETS.routes.map((entry) => entry.path);
    expect(paths).toContain("/");
    expect(paths).toContain("/map");
    expect(new Set(paths).size).toBe(paths.length);
  });

  it("gives every route a real ceiling on every metric and a reason to be listed", () => {
    for (const entry of PERFORMANCE_BUDGETS.routes) {
      expect(entry.path.startsWith("/"), entry.path).toBe(true);
      expect(entry.readySelector.length, entry.path).toBeGreaterThan(0);
      expect(entry.why.trim().length, entry.path).toBeGreaterThan(0);
      for (const metric of BUDGET_METRICS) {
        expect(Number.isFinite(entry[metric]), `${entry.path} ${metric}`).toBe(true);
        // A PAGE owes a positive ceiling on every metric. A route that answers
        // a redirect draws nothing and runs no script, so its honest ceiling on
        // those metrics is zero, and the shape it must keep instead is pinned
        // by "a budgeted route that redirects" below.
        if (entry.redirectsTo) continue;
        expect(entry[metric], `${entry.path} ${metric}`).toBeGreaterThan(0);
      }
    }
  });
});

describe("findBudgetBreaches", () => {

  it("names the metric, the figure and how far past it went", () => {
    const breaches = findBudgetBreaches(
      [route()],
      new Map([["/x", measurement({ jsDecodedKB: 1500 })]]),
    );
    expect(breaches).toEqual([
      { path: "/x", metric: "jsDecodedKB", measured: 1500, budget: 1000, overBy: 50 },
    ]);
  });

  it("fails a route nobody measured rather than reading silence as a pass", () => {
    const breaches = findBudgetBreaches([route()], new Map());
    expect(breaches.map((breach) => breach.metric)).toEqual([...BUDGET_METRICS]);
    expect(breaches.every((breach) => Number.isNaN(breach.measured))).toBe(true);
  });
});

describe("formatBreachTable", () => {

  it("says a missing figure was not measured instead of printing NaN", () => {
    expect(formatBreachTable(findBudgetBreaches([route()], new Map()))).toContain(
      "not measured",
    );
  });
});

// THE RESAMPLE IS SYMMETRIC, and this is where that is held.
//
// The trigger buys extra samples where a verdict is decided by jitter. The
// first cut fired on any median at or above `ceiling * (1 - margin)`, a band
// with no upper edge, so it spent evidence on every breach and on nothing
// sitting comfortably under the line: a rescue budget rather than a
// measurement. The captain's decision (7 September 2026) is that the band be
// symmetric, so a figure just under and a figure just over buy the same
// evidence and a route far over its ceiling buys none.
describe("medianSitsOnTheLine", () => {
  // A margin of 10 per cent of a 300 ms ceiling is a 30 ms band either side.
  const method: BudgetMethod = {
    ...PERFORMANCE_BUDGETS.method,
    resampleRuns: 2,
    resampleWithinCeilingPct: 10,
  };
  const ceilings = { lcpMs: 300 };
  const at = (...lcps: number[]): SampleRow[] =>
    lcps.map((lcpMs) => ({ serverRenderMs: 0, jsDecodedKB: 0, requests: 0, lcpMs }));

  it("still buys evidence for samples that disagree far under the ceiling", () => {
    // Symmetry narrows the on-the-line band; it must not take the spread rule
    // with it, or a route that could not measure itself would be judged on the
    // disagreement.
    const wild = at(20, 200, 900);
    expect(medianSitsOnTheLine(wild, ceilings, method)).toBe(false);
    expect(samplesDisagree(wild, method)).toBe(true);
    expect(routeNeedsMoreEvidence(wild, ceilings, method, 2)).toBe(true);
  });
});

// A VERDICT IS UNANIMOUS OR IT IS NOT A VERDICT.
//
// The sweep already resampled, took the median and WARNED when a route's own
// samples sat further apart than the tracked width. The warning changed
// nothing: a route whose samples spread 133 per cent still failed on its
// median, so a loaded runner read as a breach. Two runs of job 103319591915 on
// the identical commit 3ebac98ac shared three of their eleven breached routes,
// and every route unique to one of them straddled its own ceiling.
//
// So the samples now decide whether their own median is a verdict at all: a
// clock whose samples disagree past `sampleSpreadWarnPct` and STRADDLE the
// ceiling did not measure that ceiling, and is reported unmeasured rather than
// failed. A run of which NOT ONE sample met the ceiling is over budget however
// wide it was, because every median that evidence allows is over: that is the
// half that keeps a genuinely slow route failing. A run entirely under its
// ceiling decided a pass the same way. The report reads both ways, so a
// straddling run is named whichever side its median fell on, and only the
// breach list is ever gated. Counts are never excused: see CLOCK_METRICS.
describe("judgeBudgets", () => {
  const method: BudgetMethod = { ...PERFORMANCE_BUDGETS.method, sampleSpreadWarnPct: 12 };
  const lcps = (...values: number[]): SampleRow[] =>
    values.map((lcpMs) => ({ serverRenderMs: 0, jsDecodedKB: 0, requests: 0, lcpMs }));
  const judge = (samples: SampleRow[], lcpMs = 300) =>
    judgeBudgets(
      [route({ lcpMs })],
      new Map([["/x", measurement({ lcpMs: median(samples.map((s) => s.lcpMs)) })]]),
      new Map([["/x", samples]]),
      method,
    );

  it("fails a route whose tight samples all sit over the ceiling", () => {
    const verdict = judge(lcps(392, 400, 408));
    expect(verdict.unmeasured).toEqual([]);
    expect(verdict.breaches.map((breach) => breach.metric)).toEqual(["lcpMs"]);
    expect(defined(verdict.breaches[0]).measured).toBe(400);
  });

  it("reports a wide run that straddles its ceiling as unmeasured rather than breached", () => {
    // /choose-city, second run of 3ebac98ac: 62 per cent apart around a 300 ms
    // ceiling, and the first run of the same commit measured it 336.
    const verdict = judge(lcps(476, 336, 356, 408, 256));
    expect(verdict.breaches).toEqual([]);
    expect(verdict.unmeasured).toEqual([
      {
        path: "/x",
        metric: "lcpMs",
        budget: 300,
        median: 356,
        min: 256,
        max: 476,
        spreadPct: 62,
      },
    ]);
  });

  it("still fails a wide run in which no sample met the ceiling", () => {
    // Wide is not a licence. /today's first run of 3ebac98ac spread 103 per
    // cent, and its fastest of seven samples was 352 ms against a 300 ms
    // ceiling: not one of the seven ever met the line.
    const verdict = judge(lcps(392, 744, 480, 848, 680, 372, 352));
    expect(verdict.unmeasured).toEqual([]);
    expect(verdict.breaches.map((breach) => breach.metric)).toEqual(["lcpMs"]);
  });

  it("fails a parked regression that one warm sample happened to straddle", () => {
    // Six of seven samples at 1200 ms against a 300 ms ceiling, with one warm
    // 290 ms sample. It straddles and it is wide, but the median is 900 ms over
    // the line against a half-spread of 455: noise that size did not put the
    // median there, so the excess does not fit inside the spread that is
    // supposed to explain it.
    const verdict = judge(lcps(290, 1200, 1200, 1200, 1200, 1200, 1200));
    expect(verdict.unmeasured).toEqual([]);
    expect(verdict.breaches.map((breach) => breach.metric)).toEqual(["lcpMs"]);
  });

  it("never excuses a count, however wide and however it straddled", () => {
    // The hole a clock-shaped rule may not leave: an extra chunk on some
    // navigations reads as requests 44, 60 and 62 against a ceiling of 46. That
    // is a route doing different work rather than a loaded box, so the median
    // is judged and the sweep goes red.
    const samples: SampleRow[] = [44, 60, 62].map((requests) => ({
      serverRenderMs: 0,
      jsDecodedKB: 0,
      requests,
      lcpMs: 0,
    }));
    const verdict = judgeBudgets(
      [route({ requests: 46 })],
      new Map([["/x", measurement({ requests: 60 })]]),
      new Map([["/x", samples]]),
      method,
    );
    expect(verdict.unmeasured).toEqual([]);
    expect(verdict.breaches.map((breach) => breach.metric)).toEqual(["requests"]);
    expect(defined(verdict.breaches[0]).measured).toBe(60);
  });

  it("fails a straddling run whose samples agreed, because that is the line rather than the noise", () => {
    // 4 per cent apart: the route really does sit on its ceiling, and a run
    // that agrees with itself has measured that.
    const verdict = judge(lcps(296, 304, 308));
    expect(verdict.unmeasured).toEqual([]);
    expect(verdict.breaches.map((breach) => breach.metric)).toEqual(["lcpMs"]);
  });
});

// A RUN MAY NOT REFUSE A MEDIAN AND BANK IT IN THE SAME LOG.
//
// The ratchet table names ceilings with slack worth taking down. A metric this
// run could not decide has no slack worth taking down: the fast samples that
// made its median look generous are the next sweep's red, and lowering the
// ceiling off them recreates the flake this change fixes.
describe("bankableRatchetCandidates", () => {
  const method: BudgetMethod = { ...PERFORMANCE_BUDGETS.method, sampleSpreadWarnPct: 12 };
  const budgets = [route({ lcpMs: 900, serverRenderMs: 150 })];
  const measured = new Map([["/x", measurement({ lcpMs: 115, serverRenderMs: 10 })]]);
  const samples: SampleRow[] = [100, 110, 120, 1000].map((lcpMs) => ({
    serverRenderMs: 10,
    jsDecodedKB: 100,
    requests: 5,
    lcpMs,
  }));

  it("drops a metric this run could not decide, and keeps the rest", () => {
    const { unmeasured } = judgeBudgets(budgets, measured, new Map([["/x", samples]]), method);
    expect(unmeasured.map((entry) => entry.metric)).toEqual(["lcpMs"]);
    const candidates = findRatchetCandidates(budgets, measured);
    expect(candidates.map((candidate) => candidate.metric)).toContain("lcpMs");
    const bankable = bankableRatchetCandidates(candidates, unmeasured);
    expect(bankable.map((candidate) => candidate.metric)).not.toContain("lcpMs");
    expect(bankable.map((candidate) => candidate.metric)).toContain("serverRenderMs");
  });
});

describe("formatUnmeasuredTable", () => {

  it("names the route, the spread and the ceiling the run could not decide", () => {
    const table = formatUnmeasuredTable([
      { path: "/activity", metric: "lcpMs", budget: 300, median: 396, min: 212, max: 512, spreadPct: 76 },
    ]);
    expect(table).toContain("/activity");
    expect(table).toContain("LCP (ms)");
    expect(table).toContain("212 to 512");
    expect(table).toContain("76%");
    expect(table).toContain("300");
  });
});

describe("formatBudgetHeadroomMarkdown", () => {
  const route = (path: string): RouteBudget => ({
    path,
    readySelector: "main",
    why: "test",
    serverRenderMs: 100,
    jsDecodedKB: 200,
    requests: 10,
    lcpMs: 1000,
  });

  it("lists the fullest route first, as a share of each ceiling", () => {
    const measured = new Map<string, RouteMeasurement>([
      ["/calm", { serverRenderMs: 10, jsDecodedKB: 20, requests: 1, lcpMs: 100 }],
      ["/tight", { serverRenderMs: 50, jsDecodedKB: 190, requests: 5, lcpMs: 500 }],
    ]);
    const lines = formatBudgetHeadroomMarkdown([route("/calm"), route("/tight")], measured).split("\n");
    expect(lines[4]).toBe("| `/tight` | ▰▰▰▰▰▰▰▰▰▰ 95% | 50% | 95% | 50% | 50% |");
    expect(lines[5]).toBe("| `/calm` | ▰▱▱▱▱▱▱▱▱▱ 10% | 10% | 10% | 10% | 10% |");
  });
});
