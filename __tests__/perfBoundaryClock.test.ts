import { describe, expect, it } from "vitest";

import {
  PERFORMANCE_BUDGETS,
  findMethodWarnings,
  formatSampleTable,
  resolveCountBoundary,
  type SampleRow,
} from "../lib/performanceBudgets";

/**
 * The gate that fails on unchanged code (#1314), pinned.
 *
 * A docs-only commit on main measured `/today` at 54 requests where the same
 * tree had measured 43, because the moment the count stopped was timed by the
 * HARNESS: Playwright polls for a visible selector, then asks the page for its
 * clock, and both take longer on a loaded runner. The app's post-paint idle
 * warmup (`lib/mapWarmup.ts`, a 2000 ms idle timeout) then lands inside the
 * count or outside it depending on that delay.
 *
 * The boundary is now the PAGE's own: the later of its load event and the first
 * in-page frame its readiness gate held. These cases are written so that the
 * old behaviour - taking the harness figure - fails every one of them.
 */
describe("resolveCountBoundary", () => {
  it("ignores a late harness observation when the page timed its own readiness", () => {
    // The shape of the flake: the page was ready at 900 ms, the harness only
    // said so at 2400 ms, and an idle prefetch burst started at 1400 ms.
    const { boundaryMs, source } = resolveCountBoundary({
      loadEventEndMs: 820,
      pageReadyAtMs: 900,
      harnessReadyAtMs: 2_400,
    });

    expect(boundaryMs).toBe(900);
    expect(source).toBe("page-ready");
    // The old behaviour counted to 2400 and swallowed the burst.
    expect(boundaryMs).toBeLessThan(1_400);
  });
});

function sample(requests: number, boundarySource?: SampleRow["boundarySource"]): SampleRow {
  return {
    serverRenderMs: 5,
    jsDecodedKB: 900,
    requests,
    lcpMs: 100,
    ...(boundarySource ? { boundarySource } : {}),
  };
}

describe("findMethodWarnings", () => {
  it("names a route whose own samples sat further apart than the tracked width", () => {
    const warnings = findMethodWarnings(
      new Map([["/today", [sample(43), sample(52), sample(54)]]]),
      PERFORMANCE_BUDGETS.method.sampleSpreadWarnPct,
    );

    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("/today requests");
    expect(warnings[0]).toContain("43 to 54");
  });
});

describe("formatSampleTable", () => {
  it("prints every sample beside its median, which is the evidence #1314 asked for", () => {
    const table = formatSampleTable(new Map([["/today", [sample(43), sample(52), sample(54)]]]));

    expect(table).toContain("43 / 52 / 54");
    expect(table).toContain("spread");
  });
});
