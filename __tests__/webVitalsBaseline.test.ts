import { describe, expect, it } from "vitest";

import {
  CWV_BASELINE,
  REQUIRED_BASELINE_DEVICES,
  REQUIRED_BASELINE_ROUTES,
  REQUIRED_LCP_ROUTES,
  REQUIRED_PRODUCT_TIMINGS,
  carriedDebtKeys,
  findProductTimingRegressions,
  findUnownedDebt,
  findUnrecordedRoutes,
  findVitalsRegressions,
  mergeVitalsRecords,
  productTimingKey,
  vitalsRecordKey,
  type ProductTimingRecord,
  type VitalsRecord,
} from "@/lib/webVitalsBaseline";
import { defined } from "@/__tests__/helpers/defined";
import { findComparableVitalsRegressions } from "@/e2e/helpers/cwvComparison";

// The always-on half of the speed rating.
//
// The browser sweep (e2e/cwv-baseline.spec.ts) is an hour of wall clock and
// belongs to its own job. These are the rules that decide what its numbers
// MEAN, plus the standing checks on the recorded table itself: every route the
// audit named is recorded, and every figure over its R2 target owns its reason.
// Both run in the ordinary `npm test`, so a table that quietly loses a route or
// quietly records a slower number fails on the commit that does it.

const record = (over: Partial<VitalsRecord> = {}): VitalsRecord => ({
  path: "/",
  device: "mobile",
  temperature: "cold",
  lcpMs: 1000,
  inpMs: 40,
  cls: 0.01,
  ...over,
});

const invalidNumbers = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1];

describe("the regression rule", () => {
  it("fences only route metrics measured by the baseline method", () => {
    const paths = ["/", "/map", "/near", "/pal", "/plan", "/today", "/tonight"];
    const baseline: VitalsRecord[] = (["mobile", "desktop"] as const).flatMap((device) =>
      (["cold", "warm"] as const).flatMap((temperature) =>
        paths.map((path) => record({ path, device, temperature })),
      ),
    );
    const measured = new Map(baseline.map((row) => [
      vitalsRecordKey(row.path, row.device, row.temperature),
      { lcpMs: 10000, inpMs: 10000, cls: 10 },
    ]));
    const actual = findComparableVitalsRegressions(baseline, measured, "2026-09-06")
      .map(({ key, metric }) => `${key}:${metric}`).sort();
    const expected = (["mobile", "desktop"] as const).flatMap((device) =>
      (["cold", "warm"] as const).flatMap((temperature) =>
        ["/", "/map", "/near", "/plan"].flatMap((path) =>
          (path === "/plan" || path === "/" ? ["lcpMs", "cls"] : ["lcpMs", "inpMs", "cls"])
            .map((metric) => `${device}:${temperature}:${path}:${metric}`),
        ),
      ),
    ).sort();
    expect(actual).toEqual(expected);
    expect(findComparableVitalsRegressions(baseline, measured, "2026-12-05")).toHaveLength(baseline.length * 3);
  });

  it("fails a figure past the allowance and passes one inside it", () => {
    const baseline = [record({ lcpMs: 1000 })];
    const key = vitalsRecordKey("/", "mobile", "cold");

    const inside = findVitalsRegressions(
      baseline,
      new Map([[key, { lcpMs: 1290, inpMs: 40, cls: 0.01 }]]),
    );
    expect(inside).toEqual([]);

    const past = findVitalsRegressions(
      baseline,
      new Map([[key, { lcpMs: 1400, inpMs: 40, cls: 0.01 }]]),
    );
    expect(past).toHaveLength(1);
    expect(past[0]).toMatchObject({ metric: "lcpMs", baseline: 1000, measured: 1400 });
  });

  it("fences a product timing on the same rule", () => {
    const timing: ProductTimingRecord = {
      key: "map-usable-venues",
      label: "usable venue results on /map",
      device: "mobile",
      startedAt: "navigation start",
      ms: 4000,
    };
    const key = productTimingKey("map-usable-venues", "mobile");
    expect(findProductTimingRegressions([timing], new Map())).toEqual([]);
    expect(findProductTimingRegressions([timing], new Map([[key, 0]]))).toEqual([]);
    expect(findProductTimingRegressions([timing], new Map([[key, 5100]]))).toEqual([]);
    expect(findProductTimingRegressions([timing], new Map([[key, 5300]]))).toHaveLength(1);
    for (const measured of invalidNumbers) {
      expect(findProductTimingRegressions([timing], new Map([[key, measured]]))).toEqual([
        { key, metric: "ms", label: timing.label, baseline: 4000, measured, allowed: 5200 },
      ]);
    }
  });
});

describe("the recorded table", () => {
  it("records every route the audit named on the required device, cold and warm", () => {
    const missing = findUnrecordedRoutes(
      REQUIRED_BASELINE_ROUTES,
      CWV_BASELINE.routes,
      REQUIRED_BASELINE_DEVICES,
    );
    expect(missing, `Unrecorded, so nothing can regress them: ${missing.join(", ")}`).toEqual([]);
  });

  it("never loses the /map first-pin timing or its cold LCP, whatever else a run reached", () => {
    // These two are the fence the map fix is judged by, so they are required by
    // NAME rather than by counting whatever rows a run produced.
    const timings = new Set(
      CWV_BASELINE.productTimings.map((timing) => productTimingKey(timing.key, timing.device)),
    );
    for (const key of REQUIRED_PRODUCT_TIMINGS) {
      for (const device of REQUIRED_BASELINE_DEVICES) {
        const required = productTimingKey(key, device);
        expect(timings.has(required), `${required} is required and unrecorded`).toBe(true);
      }
    }

    const rows = new Set(
      CWV_BASELINE.routes.map((row) => vitalsRecordKey(row.path, row.device, row.temperature)),
    );
    for (const path of REQUIRED_LCP_ROUTES) {
      for (const device of REQUIRED_BASELINE_DEVICES) {
        for (const temperature of ["cold", "warm"] as const) {
          const required = vitalsRecordKey(path, device, temperature);
          expect(rows.has(required), `${required} is required and unrecorded`).toBe(true);
        }
      }
    }
  });
});

describe("the merge a record run writes with", () => {
  it("keeps a still-breached row's own recorded reason rather than dropping it on the floor", () => {
    const before = [record({ lcpMs: 4000, debt: "the map streams shards" })];
    const merged = mergeVitalsRecords(before, [record({ lcpMs: 4100 })]);
    expect(defined(merged[0]).debt).toBe("the map streams shards");
    expect(carriedDebtKeys(before, merged)).toEqual([vitalsRecordKey("/", "mobile", "cold")]);
    expect(findUnownedDebt(merged)).toEqual([]);
  });
});
