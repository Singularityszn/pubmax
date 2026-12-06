import type { SavedPlanPage } from "@/lib/authorCrawlList";

type PlanSummary = SavedPlanPage["plans"][number];

/** A plan that started this long ago still leads Tonight: the night is on. */
const TONIGHT_PLAN_LIVE_MS = 6 * 60 * 60_000;

/** How many of the account's other plans Tonight lists under the plan entry. */
const TONIGHT_OTHER_PLANS_LIMIT = 3;

/**
 * Tonight's plans: the one that leads (the soonest that has not finished) and
 * the rest, soonest first. A plan with no readable start, or one that started
 * more than six hours ago, never leads.
 */
export function tonightPlans(
  plans: readonly PlanSummary[],
  nowMs: number,
): { lead: PlanSummary | null; others: PlanSummary[] } {
  const timed = plans
    .map((plan) => ({ plan, at: Date.parse(plan.startTime) }))
    .filter(({ at }) => Number.isFinite(at) && at >= nowMs - TONIGHT_PLAN_LIVE_MS)
    .sort((a, b) => a.at - b.at || a.plan.id.localeCompare(b.plan.id));
  const lead = timed[0]?.plan ?? null;
  const others = timed.slice(1, 1 + TONIGHT_OTHER_PLANS_LIMIT).map(({ plan }) => plan);
  return { lead, others };
}
