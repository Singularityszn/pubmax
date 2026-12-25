import { describe, expect, it, vi } from "vitest";

import {
  installPlanGenerateRouteHooks,
  PLAN_GENERATION_TEST_NOW,
  POST,
  preparePlanGeneration,
} from "./helpers/planGenerateRoute";

// POST /api/plans/generate: serving ownership after request words, decimal money,
// alcohol-free intent and unpriced drink and venue descriptions.
// The mocks, fixtures and hooks are shared in __tests__/helpers/planGenerateRoute.ts.
describe("POST /api/plans/generate", () => {
  installPlanGenerateRouteHooks();

  it.each(["£20.00", "£20,00", "20.00 pounds", "20,00 quid"].flatMap((amount) => [
    { query: `3 pubs in Clapham, ${amount} per person, pints under£5` },
    { query: "3 pubs in Clapham", context: { foodNeeds: [`${amount} per person, pints under£5`] } },
  ]))("preserves decimal per-person totals beside pint caps: %j", async (input) => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(PLAN_GENERATION_TEST_NOW);
    try {
      const request = () => new Request("http://localhost/api/plans/generate", { method: "POST", body: JSON.stringify(input) });
      const prepared = await preparePlanGeneration(request(), PLAN_GENERATION_TEST_NOW);
      expect(prepared).toHaveProperty("prepared");
      if (!("prepared" in prepared)) throw new Error("Expected route budget preparation");
      expect(prepared.prepared.context).toMatchObject({ zeroProof: false, budgetLimitPence: 2000 });
      const response = await POST(request());
      const body = await response.json();
      expect(response.status, JSON.stringify(body)).toBe(200);
      expect(body.inferredContext).toMatchObject({ zeroProof: false, budgetLimitPence: 2000 });
      expect(body.budgetSummary).toMatchObject({ limitPence: 2000, withinLimit: true });
      for (const entry of body.stops.flatMap((stop: { alternatives: unknown[] }) => [stop, ...stop.alternatives])) {
        expect(entry.estimatedPintPricePence).toBeLessThanOrEqual(500);
      }
    } finally {
      clock.mockRestore();
    }
  });
});
