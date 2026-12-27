/**
 * A Plan saved with no account. The host seat it leaves has no account behind
 * it, so only the browser that made the Plan holds its member cookie and may
 * change it. The first sign-in in that browser takes the seat, once. A Plan
 * that nobody takes stops answering a few days after its night.
 */

/** The host seat stores no name. Invite and Plan pages already word this label. */
export const GUEST_HOST_NAME = "Your host";

/** One address may save this many Plans with no account in an hour. */
export const GUEST_PLAN_ADDRESS_LIMIT = 20;
export const GUEST_PLAN_ADDRESS_WINDOW_MS = 60 * 60_000;
/** One browser may save this many Plans with no account in a day. */
export const GUEST_PLAN_DEVICE_LIMIT = 5;
export const GUEST_PLAN_DEVICE_WINDOW_MS = 24 * 60 * 60_000;

/** How long a Plan with no account answers after its night. */
export const GUEST_PLAN_LIFE_DAYS = 3;
/** A night counts as no later than this after the save, however far ahead its start says. */
const GUEST_PLAN_NIGHT_HORIZON_DAYS = 14;
const DAY_MS = 24 * 60 * 60_000;
/** Plans older than this were saved under the earlier rules and do not expire. */
const GUEST_PLAN_RULE_START_MS = Date.parse("2026-12-27T00:00:00.000Z");

/** A Plan under this rule that no account has taken. It earns nobody points, and no account owns it in any list. */
export function isUnclaimedGuestPlan(plan: { createdAt: string; ownerUserId: string | null | undefined }): boolean {
  return !plan.ownerUserId && Date.parse(plan.createdAt) >= GUEST_PLAN_RULE_START_MS;
}

/** When an unclaimed Plan stops answering, or null for a Plan this rule does not cover. */
export function guestPlanExpiresAt(plan: { createdAt: string; startTime: string }): number | null {
  const created = Date.parse(plan.createdAt);
  if (!(created >= GUEST_PLAN_RULE_START_MS)) return null;
  const start = Date.parse(plan.startTime);
  const night = Math.min(Math.max(Number.isFinite(start) ? start : created, created), created + GUEST_PLAN_NIGHT_HORIZON_DAYS * DAY_MS);
  return night + GUEST_PLAN_LIFE_DAYS * DAY_MS;
}

/** Whether this viewer is the browser that hosts a Plan with no account. A claimed seat never answers a signed-out viewer. */
export function isGuestHost(viewer: { signedOut: boolean; role: "host" | "guest" | null }): boolean {
  return viewer.signedOut && viewer.role === "host";
}
