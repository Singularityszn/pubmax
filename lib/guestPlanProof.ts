// Whose sign-in a guest's Plan was waiting for.
//
// A tab that nobody owns may hold a guest's Plan. When an account reaches that
// tab, only a sign-in made from the tab itself proves the guest is that person:
// a sign-in completed here, or the emailed link this tab asked for, completed
// in another tab. Any other arrival is somebody else until shown otherwise.

type ReadableStorage = Pick<Storage, "getItem">;
type WritableStorage = Pick<Storage, "getItem" | "setItem">;
type RemovableStorage = Pick<Storage, "getItem" | "removeItem">;

type TabRecord = {
  /** The device's owner when this tab last had no account. Empty means nobody. */
  guestOf?: string;
  /** The device's last change of account at that moment. A tab that was closed or asleep through another one holds an old Plan. */
  since?: string;
  attempt?: { id: string; expiresAt: number };
  /** The attempt whose link was opened here. */
  opened?: string;
  signedIn?: { userId: string; expiresAt: number };
};

export const AUTH_ATTEMPT_TTL_MS = 60 * 60_000;
/** Session storage: this tab's own sign-in, never another tab's. */
export const TAB_SIGN_IN_KEY = "pubmax:tab-sign-in:v1";
/** Local storage: the account that the last completed attempt signed in. */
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
export function tokenUserId(accessToken: string): string | null {
  try {
    const payload = accessToken.split(".")[1];
    const claims = payload ? JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/"))) as { sub?: unknown } : null;
    return typeof claims?.sub === "string" && claims.sub ? claims.sub : null;
  } catch {
    return null;
  }
}

/** Nobody is signed in here, so from now on what this tab holds is a guest's. */
export function noteGuestTab(session: WritableStorage | null, deviceOwner: string | null, lastChange: string | null): void {
  if (read<TabRecord>(session, TAB_SIGN_IN_KEY).guestOf === undefined) note(session, { guestOf: deviceOwner ?? "", since: lastChange ?? "" });
}

/** An account came and went on this device after this tab's guest was here. */
export function guestTabIsFromBefore(session: ReadableStorage | null, lastChange: string | null): boolean {
  const { guestOf, since } = read<TabRecord>(session, TAB_SIGN_IN_KEY);
  return guestOf !== undefined && since !== (lastChange ?? "");
}

export function noteTabAttempt(session: WritableStorage | null, id: string, expiresAt: number): void {
  note(session, { attempt: { id, expiresAt } });
}

/** The emailed link or provider sign-in this tab last asked for. */
export function tabAttemptId(session: ReadableStorage | null): string | null {
  return read<TabRecord>(session, TAB_SIGN_IN_KEY).attempt?.id ?? null;
}

/** Whether `userId` came through the link of `attemptId`. Null means that this tab cannot tell yet. */
export function linkSignedIn(local: ReadableStorage | null, session: ReadableStorage | null, attemptId: string, userId: string): boolean | null {
  const link = read<{ attemptId: string; userId: string }>(local, LINK_SIGN_IN_KEY);
  if (link.userId === userId) return link.attemptId === attemptId;
  return read<TabRecord>(session, TAB_SIGN_IN_KEY).signedIn?.userId === userId ? false : null;
}

export function noteTabSignIn(session: WritableStorage | null, accessToken: string, now = Date.now()): void {
  const userId = tokenUserId(accessToken);
  if (userId) note(session, { signedIn: { userId, expiresAt: now + AUTH_ATTEMPT_TTL_MS } });
}

function madeBy(signedIn: TabRecord["signedIn"], userId: string, now: number): boolean {
  return signedIn?.userId === userId && signedIn.expiresAt > now;
}

/** `userId` signed in from this tab itself. A link that opened in another tab does not count. */
export function tabMadeSignIn(session: ReadableStorage | null, userId: string, now = Date.now()): boolean {
  return madeBy(read<TabRecord>(session, TAB_SIGN_IN_KEY).signedIn, userId, now);
}

/** A sign-in that did not finish proves nothing. */
export function forgetTabSignIn(session: WritableStorage | null, accessToken: string): void {
  const { signedIn } = read<TabRecord>(session, TAB_SIGN_IN_KEY);
  if (signedIn && signedIn.userId === tokenUserId(accessToken)) note(session, { signedIn: undefined });
}

/** True in the tab that a link opened, which holds none of the Plan it was asked for from. */
export function tabOpenedLink(session: ReadableStorage | null, attemptId: string): boolean {
  return read<TabRecord>(session, TAB_SIGN_IN_KEY).opened === attemptId;
}

export function noteOpenedLink(session: WritableStorage | null, attemptId: string): void {
  note(session, { opened: attemptId });
}

/** Written before the session is installed, so the tab that asked can read it when the account arrives. Returns the way back. */
export function noteLinkSignIn(local: (WritableStorage & RemovableStorage) | null, attemptId: string | null, accessToken: string): () => void {
  const userId = tokenUserId(accessToken);
  if (!attemptId || !userId) return () => {};
  try {
    const before = local?.getItem(LINK_SIGN_IN_KEY) ?? null;
    local?.setItem(LINK_SIGN_IN_KEY, JSON.stringify({ attemptId, userId }));
    return () => takeBackLinkSignIn(local, attemptId, before);
  } catch {
    // The tab that asked then treats the arrival as somebody else's.
    return () => {};
  }
}

/** A new request for `attemptId` starts without proof. */
export function forgetLinkSignIn(local: (WritableStorage & RemovableStorage) | null, attemptId: string): void {
  takeBackLinkSignIn(local, attemptId, null);
}

/** Takes back the note of `attemptId` and leaves `before`, the note that it replaced. */
function takeBackLinkSignIn(local: (WritableStorage & RemovableStorage) | null, attemptId: string, before: string | null): void {
  try {
    if (read<{ attemptId: string }>(local, LINK_SIGN_IN_KEY).attemptId !== attemptId) return;
    local?.removeItem(LINK_SIGN_IN_KEY);
    if (before) local?.setItem(LINK_SIGN_IN_KEY, before);
  } catch {
    // Storage that cannot be changed did not keep the proof either.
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
  if (madeBy(signedIn, userId, now)) return false;
  if (!attempt || !(attempt.expiresAt > now)) return true;
  const link = read<{ attemptId: string; userId: string }>(local, LINK_SIGN_IN_KEY);
  return link.attemptId !== attempt.id || link.userId !== userId;
}

/** This tab asked for a link that can still be opened, so the proof for `userId` may be on its way. */
export function guestPlanAwaitsProof(local: ReadableStorage | null, session: ReadableStorage | null, userId: string, now = Date.now()): boolean {
  const { attempt } = read<TabRecord>(session, TAB_SIGN_IN_KEY);
  return Boolean(attempt && attempt.expiresAt > now) && guestPlanIsSomebodyElses(local, session, userId, now);
}
