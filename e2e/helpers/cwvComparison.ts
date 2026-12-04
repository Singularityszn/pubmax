import { findProductTimingRegressions, type ProductTimingRecord } from "../../lib/webVitalsBaseline";

export function findComparableProductTimingRegressions(
  baseline: readonly ProductTimingRecord[],
  measured: ReadonlyMap<string, number>,
) {
  return findProductTimingRegressions(
    baseline.filter(({ key }) => key !== "plan-editable" && key !== "plan-acknowledged-save"),
    measured,
  );
}
