import { describe, expect, it } from "vitest";
import {
  buildPlanGenerationIntakeBody, createPlanIntakeDraft, 
  type PlanGenerationIntakeBody, type PlanTimeWindowId,
} from "@/lib/planIntake";
import { parsePlanGenerationRequest } from "@/lib/planGenerationRequest";
import { reconcilePlanContext } from "@/lib/planGenerationContext";

async function reconcileBody(body: PlanGenerationIntakeBody, now: Date) {
  const parsed = await parsePlanGenerationRequest(new Request("http://localhost/api/plans/generate", {
    method: "POST", body: JSON.stringify(body),
  }), now);
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) throw new Error(parsed.message);
  return reconcilePlanContext(parsed.value.query, parsed.value.context, parsed.value.intake, now, parsed.value.planStartIso);
}

describe("automatic Plan start", () => {
  it.each([
    ["Daytime in Clapham", "daytime"],
    ["Get home from Clapham", "get_home"],
    ["Clapham tonight", "evening"],
    ["Clapham after work", "after_work"],
    ["Clapham late night", "late_night"],
  ])("keeps current query time ahead of the automatic fallback: %s", async (query, daypart) => {
    const body = buildPlanGenerationIntakeBody(createPlanIntakeDraft(), query, null, {}, null, "2026-11-05T20:00:00.000Z");
    const result = await reconcileBody(body, new Date("2026-11-05T09:00:00.000Z"));
    expect(result.context.daypart).toBe(daypart);
    expect(result.fieldSources.daypart).toBe("query");
    expect(body.intake.timeWindow).toBeNull();
  });

  it.each([
    ["after-work", "2026-11-05T18:15:00.000Z", "after_work"],
    ["evening", "2026-11-05T20:15:00.000Z", "evening"],
    ["late", "2026-11-05T23:15:00.000Z", "late_night"],
  ] satisfies [PlanTimeWindowId, string, string][])(
    "keeps the manually adjusted exact %s intake ahead of query and context", async (timeWindow, exactStartIso, daypart) => {
      const draft = createPlanIntakeDraft();
      draft.answers.timeWindow = timeWindow;
      draft.answers.exactStartIso = exactStartIso;
      const body = buildPlanGenerationIntakeBody(draft, "Daytime in Clapham", null, { daypart: "get_home" }, null, "2026-11-05T20:00:00.000Z");
      const result = await reconcileBody(body, new Date("2026-11-05T09:00:00.000Z"));
      expect(result.context.daypart).toBe(daypart);
      expect(result.fieldSources.daypart).toBe("intake");
      expect(body.intake.timeWindow?.exactStartIso).toBe(exactStartIso);
    },
  );
});
