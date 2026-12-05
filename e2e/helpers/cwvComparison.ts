import { findProductTimingRegressions, findVitalsRegressions, type MeasuredVitals, type ProductTimingRecord, type VitalsRecord } from "../../lib/webVitalsBaseline";

export const CWV_METHOD_DEBT = "measurement method changed by account gate; re-baseline on CI runner";
export const CWV_METHOD_CHANGED_ROUTES: Readonly<Record<string, readonly string[]>> = {
  "/": ["inpMs"],
  "/today": ["lcpMs", "inpMs", "cls"],
  "/tonight": ["lcpMs", "inpMs", "cls"],
  "/pal": ["lcpMs", "inpMs", "cls"],
  "/plan": ["inpMs"],
};
export const CWV_METHOD_CHANGED_TIMINGS = ["plan-editable", "plan-acknowledged-save"] as const;
// A baseline recorded on or after this day used the gated method, so every metric is fenced again.
const CWV_METHOD_CHANGED_ON = "2026-12-05";

export function cwvMethodChanged(recordedOn: string): boolean {
  return recordedOn < CWV_METHOD_CHANGED_ON;
}

export function findComparableVitalsRegressions(
  baseline: readonly VitalsRecord[],
  measured: ReadonlyMap<string, MeasuredVitals>,
  recordedOn: string,
) {
  if (!cwvMethodChanged(recordedOn)) return findVitalsRegressions(baseline, measured);
  const paths = new Map(baseline.map((row) => [`${row.device}:${row.temperature}:${row.path}`, row.path]));
  return findVitalsRegressions(baseline, measured).filter(({ key, metric }) => {
    const path = paths.get(key);
    return !path || !CWV_METHOD_CHANGED_ROUTES[path]?.includes(metric);
  });
}

export function findComparableProductTimingRegressions(
  baseline: readonly ProductTimingRecord[],
  measured: ReadonlyMap<string, number>,
  recordedOn: string,
) {
  if (!cwvMethodChanged(recordedOn)) return findProductTimingRegressions(baseline, measured);
  return findProductTimingRegressions(
    baseline.filter(({ key }) => !CWV_METHOD_CHANGED_TIMINGS.some((timing) => timing === key)),
    measured,
  );
}
