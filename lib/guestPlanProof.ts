// Whose sign-in a guest's Plan was waiting for.
//
// A tab that nobody owns may hold a guest's Plan. When an account reaches that
// tab, only a sign-in made from the tab itself proves the guest is that person:
// a sign-in completed here, or the emailed link this tab asked for, completed
// in another tab. Any other arrival is somebody else until shown otherwise.

type ReadableStorage = Pick<Storage, "getItem">;
type WritableStorage = Pick<Storage, "getItem" | "setItem">;

type TabRecord = {
  /** The device's owner when this tab last had no account. Empty means nobody. */
  guestOf?: string;
  attempt?: { id: string; expiresAt: number };
  signedIn?: { userId: string; expiresAt: number };
};

export const AUTH_ATTEMPT_TTL_MS = 60 * 60_000;
/** Session storage: this tab's own sign-in, never another tab's. */
export const TAB_SIGN_IN_KEY = "pubmax:tab-sign-in:v1";
/** Local storage: the account the last emailed or provider link signed in. */
export const LINK_SIGN_IN_KEY = "pubmax:link-sign-in:v1";

function read<T>(storage: ReadableStorage | null, key: string): Partial<T> {
  try {
    const value: unknown = JSON.parse(storage?.getItem(key) ?? "null");
    return value && typeof value === "object" ? value as Partial<T> : {};
  } catch {
    return {};
  }
}

function note(session: WritableStorage | null, part: Partial<TabRecord>): void {
  try {
    session?.setItem(TAB_SIGN_IN_KEY, JSON.stringify({ ...read<TabRecord>(session, TAB_SIGN_IN_KEY), ...part }));
  } catch {
    // Without a record the arrival counts as somebody else's.
  }
}

/** The account a token names. The auth server checks the token itself. */
function tokenUserId(accessToken: string): string | null {
  try {
    const payload = accessToken.split(".")[1];
    const claims = payload ? JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/"))) as { sub?: unknown } : null;
    return typeof claims?.sub === "string" && claims.sub ? claims.sub : null;
  } catch {
    return null;
  }
}

/** Nobody is signed in here, so from now on what this tab holds is a guest's. */
export function noteGuestTab(session: WritableStorage | null, deviceOwner: string | null): void {
  if (read<TabRecord>(session, TAB_SIGN_IN_KEY).guestOf === undefined) note(session, { guestOf: deviceOwner ?? "" });
}

export function noteTabAttempt(session: WritableStorage | null, id: string, expiresAt: number): void {
  note(session, { attempt: { id, expiresAt } });
}

/** The emailed link or provider sign-in this tab last asked for. */
export function tabAttemptId(session: ReadableStorage | null): string | null {
  return read<TabRecord>(session, TAB_SIGN_IN_KEY).attempt?.id ?? null;
}

export function noteTabSignIn(session: WritableStorage | null, accessToken: string, now = Date.now()): void {
  const userId = tokenUserId(accessToken);
  if (userId) note(session, { signedIn: { userId, expiresAt: now + AUTH_ATTEMPT_TTL_MS } });
}

/** Written before the session is installed, so the tab that asked can read it when the account arrives. */
export function noteLinkSignIn(local: WritableStorage | null, attemptId: string | null, accessToken: string): void {
  const userId = tokenUserId(accessToken);
  if (!attemptId || !userId) return;
  try {
    local?.setItem(LINK_SIGN_IN_KEY, JSON.stringify({ attemptId, userId }));
  } catch {
    // The tab that asked then treats the arrival as somebody else's.
  }
}

/** True when an unowned tab holds a guest's Plan that `userId` has not proved is theirs. */
export function guestPlanIsSomebodyElses(
  local: ReadableStorage | null,
  session: ReadableStorage | null,
  userId: string,
  now = Date.now(),
): boolean {
  const { guestOf, attempt, signedIn } = read<TabRecord>(session, TAB_SIGN_IN_KEY);
  if (guestOf === undefined || guestOf === userId) return false;
  if (signedIn?.userId === userId && signedIn.expiresAt > now) return false;
  if (!attempt || !(attempt.expiresAt > now)) return true;
  const link = read<{ attemptId: string; userId: string }>(local, LINK_SIGN_IN_KEY);
  return link.attemptId !== attempt.id || link.userId !== userId;
}
