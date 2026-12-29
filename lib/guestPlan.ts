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

/** The claim's answer when nobody asked to keep the Plan. The page then asks its person, and takes nothing. */
export const GUEST_PLAN_ASK_STATUS = 428;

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
