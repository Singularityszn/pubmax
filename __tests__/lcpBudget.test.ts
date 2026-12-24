// LCP is budgeted like everything else a route may spend.
//
// The file already held the three LEVERS - server render, decoded JS, requests -
// and a route can hold all three and still paint late. U1 of
// docs/plans/SITE_SPEED_2026-09-01.md adds the figure a drinker actually feels
// to the same sweep, under the same method block, so the four numbers describe
// one load rather than four.
//
// KTD-2 is the law this file guards hardest: ceilings only ratchet DOWN.

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  PERFORMANCE_BUDGETS,
  findBudgetBreaches,
  findRatchetCandidates,
  formatRatchetTable,
  type RouteMeasurement,
} from "@/lib/performanceBudgets";
import { defined } from "@/__tests__/helpers/defined";

const FRONT_DOOR_BUDGET = defined(PERFORMANCE_BUDGETS.routes.find((route) => route.path === "/"));

describe("lcpMs is a budgeted metric", () => {
  // A ROUTE THAT ANSWERS A REDIRECT PAINTS NOTHING, AND ZERO IS THE HONEST
  // CEILING FOR IT.
  //
  // The sweep measures such a route through the redirect rather than the page
  // it lands on (lib/performanceBudgets.ts, `redirectsTo`), so there is no
  // largest contentful paint to hold to a number. Demanding one would force the
  // row to carry a ceiling belonging to somebody else's page, which is the
  // defect that lane exists to close.
  //
  // The exemption is NARROW and it is not a way out: a redirect row must read
  // exactly 0, not merely "not positive", and every other row still owes a real
  // ceiling.
  it("is a positive ceiling on every route that paints, and exactly zero on one that does not", () => {
    for (const route of PERFORMANCE_BUDGETS.routes) {
      expect(Number.isInteger(route.lcpMs), route.path).toBe(true);
      if (route.redirectsTo) {
        expect(route.lcpMs, `${route.path} redirects, so it paints nothing`).toBe(0);
        continue;
      }
      expect(route.lcpMs, route.path).toBeGreaterThan(0);
    }
  });

  it("passes a redirect that costs what a redirect costs", () => {
    // Zero measured against a zero ceiling is not a breach: `findBudgetBreaches`
    // only reports a figure PAST its ceiling, so a metric a redirect cannot
    // spend stays quiet rather than reading as an unmeasured route.
    const redirecting = PERFORMANCE_BUDGETS.routes.filter((route) => route.redirectsTo);
    expect(redirecting.length).toBeGreaterThan(0);
    for (const route of redirecting) {
      const measured = new Map<string, RouteMeasurement>([
        [route.path, { serverRenderMs: 5, jsDecodedKB: 0, requests: 1, lcpMs: 0 }],
      ]);
      expect(findBudgetBreaches([route], measured), route.path).toEqual([]);
    }
  });

  it("still asks the ratchet to bank the slack a redirect leaves behind", () => {
    // /onboarding keeps the serverRenderMs ceiling it had as a page, because
    // this rig has never measured what the 307 costs on the CI runner and this
    // file's own law is that a ceiling comes down on a MEASUREMENT rather than
    // on a guess. So the sweep names it as slack to bank, which is the warning
    // doing its job, and the next sweep is the oracle that lowers it.
    const onboarding = PERFORMANCE_BUDGETS.routes.find((route) => route.path === "/onboarding");
    const measured = new Map<string, RouteMeasurement>([
      ["/onboarding", { serverRenderMs: 5, jsDecodedKB: 0, requests: 1, lcpMs: 0 }],
    ]);
    const candidates = findRatchetCandidates([onboarding!], measured);
    expect(candidates.map((candidate) => candidate.metric)).toEqual(["serverRenderMs"]);
    // The metrics a redirect genuinely cannot spend are never named, because
    // both readers refuse a zero ceiling rather than dividing by it.
    expect(candidates.map((candidate) => candidate.metric)).not.toContain("lcpMs");
    expect(candidates.map((candidate) => candidate.metric)).not.toContain("jsDecodedKB");
  });

  it("fails a route that paints past its ceiling", () => {
    const route = FRONT_DOOR_BUDGET;
    const measured = new Map<string, RouteMeasurement>([
      [
        route.path,
        {
          serverRenderMs: 1,
          jsDecodedKB: 1,
          requests: 1,
          lcpMs: route.lcpMs + 1,
        },
      ],
    ]);
    const breaches = findBudgetBreaches([defined(route)], measured);
    expect(breaches.map((breach) => breach.metric)).toEqual(["lcpMs"]);
  });

  it("passes a route that paints exactly on its ceiling", () => {
    const route = FRONT_DOOR_BUDGET;
    const measured = new Map<string, RouteMeasurement>([
      [
        route.path,
        {
          serverRenderMs: 1,
          jsDecodedKB: 1,
          requests: 1,
          lcpMs: route.lcpMs,
        },
      ],
    ]);
    expect(findBudgetBreaches([defined(route)], measured)).toEqual([]);
  });
});

describe("/pal is budgeted at all", () => {
  const pal = PERFORMANCE_BUDGETS.routes.find((route) => route.path === "/pal");

  it("is measured beside the landing that sends people to it", () => {
    expect(pal, "/pal is a budgeted route").toBeTruthy();
    expect(pal?.readySelector).toBe(".palExperience");
    expect(pal?.settledSelectorHidden).toBe(".palLoading");
  });
});

// U8 of docs/plans/SITE_SPEED_2026-09-01.md: slack does not stay slack.
//
// #1296 is the record of what happens without this. A ceiling is set
// generously, the route quietly grows back into it, and nobody can say when.
// A sweep that beats a ceiling by a clear margin now NAMES the candidate, so
// the margin is banked as a lower number instead of spent.
//
// It is a warning and only a warning: it edits no file and fails no build. A
// ceiling comes down because a person decided it should, with the measurement
// in front of them.
describe("the ratchet warning", () => {
  const route = FRONT_DOOR_BUDGET;

  function measurement(over: Partial<RouteMeasurement> = {}): RouteMeasurement {
    return {
      serverRenderMs: route.serverRenderMs,
      jsDecodedKB: route.jsDecodedKB,
      requests: route.requests,
      lcpMs: route.lcpMs,
      ...over,
    };
  }

  it("stays quiet when every ceiling is snug", () => {
    const measured = new Map([[route.path, measurement()]]);
    expect(findRatchetCandidates([defined(route)], measured)).toEqual([]);
    expect(formatRatchetTable([])).toBe("");
  });

  it("names a metric beaten by more than the slack fraction", () => {
    const measured = new Map([
      [route.path, measurement({ lcpMs: Math.round(route.lcpMs * 0.5) })],
    ]);
    const candidates = findRatchetCandidates([defined(route)], measured);
    expect(candidates.map((candidate) => candidate.metric)).toEqual(["lcpMs"]);
    expect(defined(candidates[0]).underBy).toBeGreaterThanOrEqual(15);
    expect(formatRatchetTable(candidates)).toContain(route.path);
  });

  it("leaves a metric just inside the fraction alone", () => {
    // 10% under is not worth a decision; 15% is the line.
    const measured = new Map([
      [route.path, measurement({ lcpMs: Math.round(route.lcpMs * 0.9) })],
    ]);
    expect(findRatchetCandidates([defined(route)], measured)).toEqual([]);
  });

  it("never treats an unmeasured route as slack", () => {
    // That route is a BREACH, and findBudgetBreaches already says so.
    expect(findRatchetCandidates([defined(route)], new Map())).toEqual([]);
    expect(findBudgetBreaches([defined(route)], new Map()).length).toBeGreaterThan(0);
  });

  it("banks nothing on its own: no writer touches the budget file", () => {
    const source = readFileSync(
      join(__dirname, "..", "lib/performanceBudgets.ts"),
      "utf8",
    );
    // Reading the ceilings is the module's whole job; WRITING them is what a
    // warning must never do.
    expect(source).not.toMatch(/writeFile|appendFile|node:fs/);
  });
});
