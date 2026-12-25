// LCP is budgeted like everything else a route may spend.
//
// The file already held the three LEVERS - server render, decoded JS, requests -
// and a route can hold all three and still paint late. U1 of
// docs/plans/SITE_SPEED_2026-09-01.md adds the figure a drinker actually feels
// to the same sweep, under the same method block, so the four numbers describe
// one load rather than four.
//
// KTD-2 is the law this file guards hardest: ceilings only ratchet DOWN.

import { describe, expect, it } from "vitest";

import {
  PERFORMANCE_BUDGETS,
  findRatchetCandidates,
  formatRatchetTable,
  type RouteMeasurement,
} from "@/lib/performanceBudgets";
import { defined } from "@/__tests__/helpers/defined";

const FRONT_DOOR_BUDGET = defined(PERFORMANCE_BUDGETS.routes.find((route) => route.path === "/"));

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

  it("names a metric beaten by more than the slack fraction", () => {
    const measured = new Map([
      [route.path, measurement({ lcpMs: Math.round(route.lcpMs * 0.5) })],
    ]);
    const candidates = findRatchetCandidates([defined(route)], measured);
    expect(candidates.map((candidate) => candidate.metric)).toEqual(["lcpMs"]);
    expect(defined(candidates[0]).underBy).toBeGreaterThanOrEqual(15);
    expect(formatRatchetTable(candidates)).toContain(route.path);
  });
});
