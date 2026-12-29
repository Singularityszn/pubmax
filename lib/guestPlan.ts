/**
 * A Plan saved with no account. The host seat it leaves has no account behind
 * it, so only the browser that made the Plan holds its member cookie and may
 * change it. An account takes the seat, once, when its person asks to keep that
 * Plan from that browser, and the request names the Plan. A Plan that nobody takes stops answering a few days
 * after its night.
 */

/** What an account adds to a plan. A plan saved with no account already shows who's in, so this never promises that. */
export const PLAN_ACCOUNT_LEAD = "Your free account keeps the plan after the night, and you can change it from any phone.";

/** The host seat stores no name. Invite and Plan pages already word this label. */
export const GUEST_HOST_NAME = "Your host";

/** The nameless host seat reads "You" to the browser that holds it. Everyone else still reads the label above. */
export function guestHostAsYou<State extends { crew: Array<{ id: string; name: string }> }>(state: State, memberId: string): State {
  const own = (member: { id: string; name: string }) => member.id === memberId && member.name === GUEST_HOST_NAME;
  return state.crew.some(own) ? { ...state, crew: state.crew.map((member) => (own(member) ? { ...member, name: "You" } : member)) } : state;
}

/** One address may save this many Plans with no account in an hour. */
export const GUEST_PLAN_ADDRESS_LIMIT = 20;
export const GUEST_PLAN_ADDRESS_WINDOW_MS = 60 * 60_000;
/** And this many in a day: a tenth of what everyone shares, so one address that clears its cookies cannot fill the shared limit. */
export const GUEST_PLAN_ADDRESS_DAY_LIMIT = 30;
export const GUEST_PLAN_ADDRESS_DAY_WINDOW_MS = 24 * 60 * 60_000;
/** One browser may save this many Plans with no account in a day. */
export const GUEST_PLAN_DEVICE_LIMIT = 5;
export const GUEST_PLAN_DEVICE_WINDOW_MS = 24 * 60 * 60_000;
/** Everyone together may save this many Plans with no account in a day. People save a few a week, so only a flood reaches it. */
export const GUEST_PLAN_SITE_LIMIT = 300;
export const GUEST_PLAN_SITE_WINDOW_MS = 24 * 60 * 60_000;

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

/** The claim's answer when nobody asked to keep the Plan. The page then asks its person, and takes nothing. */
export const GUEST_PLAN_ASK_STATUS = 428;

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

/**
 * Whether this viewer is the browser that hosts a Plan with no account. A
 * claimed seat never answers a signed-out viewer, and `kept` is a Plan this
 * browser saved with no account that no account has taken since.
 */
export function isGuestHost(viewer: { signedOut: boolean; kept: boolean; role: "host" | "guest" | null }): boolean {
  return viewer.role === "host" && (viewer.signedOut || viewer.kept);
}

/** Whether this viewer hosts the Plan with their account, so the tools that need an account are theirs. */
export function isAccountHost(viewer: { signedIn: boolean; kept: boolean; role: "host" | "guest" | null }): boolean {
  return viewer.role === "host" && viewer.signedIn && !viewer.kept;
}
