// The hot reads have ceilings too.
//
// U7 of docs/plans/SITE_SPEED_2026-09-01.md. perf/route-budgets.json says what
// a PAGE may cost; this is the same discipline one layer down, for the public
// GETs the map, Today and Out spend on arrival. A page can hold every byte
// budget it has and still lose the night because the read behind it took a
// second.
//
// The rules live in lib/apiBudgets.ts so they are testable without a network:
// scripts/probe-api-budgets.mjs only measures.

import { describe, expect, it } from "vitest";

import {
  API_BUDGETS,
  API_BUDGET_METRICS,
  findApiBudgetBreaches,
  formatApiBreachTable,
  percentile,
  type ApiRouteMeasurement,
} from "@/lib/apiBudgets";
import { defined } from "@/__tests__/helpers/defined";

describe("percentile is nearest-rank, and says so once", () => {
  it("takes the last sample for p95 of twelve", () => {
    const samples = Array.from({ length: 12 }, (_, index) => index + 1);
    expect(percentile(samples, 0.95)).toBe(12);
    expect(percentile(samples, 0.5)).toBe(6);
  });
});

describe("a breach is reported, and an unmeasured route is not a pass", () => {
  const route = defined(API_BUDGETS.routes[0]);

  it("fails a read past its p95", () => {
    const measured = new Map<string, ApiRouteMeasurement>([
      [route.path, { p50Ms: 1, p95Ms: route.p95Ms + 1 }],
    ]);
    const breaches = findApiBudgetBreaches([defined(route)], measured);
    expect(breaches.map((breach) => breach.metric)).toEqual(["p95Ms"]);
    expect(formatApiBreachTable(breaches)).toContain(route.path);
  });

  it("reports every metric of a route nothing measured", () => {
    const breaches = findApiBudgetBreaches([defined(route)], new Map());
    expect(breaches.map((breach) => breach.metric)).toEqual([...API_BUDGET_METRICS]);
  });
});
