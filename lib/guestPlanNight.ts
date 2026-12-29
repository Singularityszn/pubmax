/** How long a Plan with no account answers after its night. */
export const GUEST_PLAN_LIFE_DAYS = 3;
/** A night counts as no later than this after the save, however far ahead its start says. */
const GUEST_PLAN_NIGHT_HORIZON_DAYS = 14;
const DAY_MS = 24 * 60 * 60_000;
/** Plans older than this were saved under the earlier rules and do not expire. */
const GUEST_PLAN_RULE_START_MS = Date.parse("2026-12-27T00:00:00.000Z");

/** Whether a Plan was saved under this rule. A seat with no account on an older Plan is from before seats carried accounts. */
export function isUnderGuestPlanRule(plan: { createdAt: string }): boolean {
  return Date.parse(plan.createdAt) >= GUEST_PLAN_RULE_START_MS;
}

/** A Plan under this rule that no account has taken. It earns nobody points, and no account owns it in any list. */
export function isUnclaimedGuestPlan(plan: { createdAt: string; ownerUserId: string | null | undefined }): boolean {
  return !plan.ownerUserId && isUnderGuestPlanRule(plan);
}

/** The latest meeting time a guest can set without bringing the expiry closer to the meeting. */
export function guestPlanHorizon(created: number): number {
  return created + GUEST_PLAN_NIGHT_HORIZON_DAYS * DAY_MS;
}

/** When an unclaimed Plan stops answering, or null for a Plan this rule does not cover. */
export function guestPlanExpiresAt(plan: { createdAt: string; startTime: string }): number | null {
  const created = Date.parse(plan.createdAt);
  if (!(created >= GUEST_PLAN_RULE_START_MS)) return null;
  const start = Date.parse(plan.startTime);
  const night = Math.min(Math.max(Number.isFinite(start) ? start : created, created), guestPlanHorizon(created));
  return night + GUEST_PLAN_LIFE_DAYS * DAY_MS;
}
