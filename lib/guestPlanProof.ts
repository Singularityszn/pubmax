// Whose sign-in a guest's Plan was waiting for.
//
// A tab that nobody owns may hold a guest's Plan. When an account reaches that
// tab, only a sign-in made from the tab itself proves the guest is that person:
// a sign-in completed here, or the emailed link this tab asked for, completed
// in another tab. Any other arrival is somebody else until shown otherwise.
//
// An emailed link belongs to one address, so every link for that address proves the
// same person. Only a hash of the address is kept, never the address. A link that was
// opened before a tab asked says nothing about who uses that tab since.

import { readTabNote, writeTabNote } from "@/lib/tabNotes";

type ReadableStorage = Pick<Storage, "getItem">;
type WritableStorage = Pick<Storage, "getItem" | "setItem">;
type RemovableStorage = Pick<Storage, "getItem" | "removeItem">;

/** What a tab asked for: one attempt, and the hash of the address its email went to. A provider sign-in names no address. */
export type AskedLink = { id: string; address?: string };
/** An attempt that still waits. It started one `AUTH_ATTEMPT_TTL_MS` before it expires. */
type WaitingLink = AskedLink & { expiresAt: number };
/** `linkedAt` is when an emailed link to the address was opened. Null for a sign-in without one, which proves only its own attempt. */
type LinkNote = { attemptId: string; address?: string; userId: string; at: number; linkedAt: number | null };

type TabRecord = {
  /** The device's owner when this tab last had no account. Empty means nobody. */
  guestOf?: string;
  /** The device's last change of account at that moment. A tab that was closed or asleep through another one holds an old Plan. */
  since?: string;
  /** The session had really ended. After a check that only failed, the device's owner may still be the one here. */
  ended?: boolean;
  attempt?: WaitingLink;
  /** The link that was opened here. A visitor is a tab that had not asked for a link to that address. */
  opened?: AskedLink & { visitor: boolean };
  signedIn?: { userId: string; address?: string; expiresAt: number };
  /** The Plan on this tab's screen is the one of the guest with this address. */
  planOf?: string;
  /** A link of the guest with this address brought the tab here, and it shows their Plan. Until the tab saves a route of its own, it is still theirs. */
  shows?: string;
};

export const AUTH_ATTEMPT_TTL_MS = 60 * 60_000;
/** Local storage: the one sign-in that this browser waits for. `lib/authRedirect.ts` writes it. */
export const AUTH_ACTIVE_ATTEMPT_KEY = "pubmax_auth_active_attempt";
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

/** This tab's own record. A browser that refuses the tab's storage leaves it in the page. */
const readTab = (session: ReadableStorage | null): Partial<TabRecord> =>
  read<TabRecord>({ getItem: (key) => readTabNote(session, key) }, TAB_SIGN_IN_KEY);

function note(session: WritableStorage | null, part: Partial<TabRecord>): void {
  writeTabNote(session, TAB_SIGN_IN_KEY, JSON.stringify({ ...readTab(session), ...part }));
}

function claim(accessToken: string, name: "sub" | "email"): string | null {
  try {
    const payload = accessToken.split(".")[1];
    const claims = payload ? JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/"))) as Record<string, unknown> : null;
    const value = claims?.[name];
    return typeof value === "string" && value ? value : null;
  } catch {
    return null;
  }
}

/** The account a token names. The auth server checks the token itself. */
export const tokenUserId = (accessToken: string): string | null => claim(accessToken, "sub");

export async function addressHash(email: string | null | undefined): Promise<string | undefined> {
  if (!email) return undefined;
  try {
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`pubmax:sign-in-address:${email.trim().toLowerCase()}`));
    return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
  } catch {
    return undefined;
  }
}

export const tokenAddress = (accessToken: string): Promise<string | undefined> => addressHash(claim(accessToken, "email"));

/** The same attempt, or two attempts for one address. */
export function sameLink(link: Partial<AskedLink>, asked: AskedLink): boolean {
  return link.id === asked.id || (asked.address !== undefined && link.address === asked.address);
}

/** The link that `userId` came through within the last hour. */
function linkNote(local: ReadableStorage | null, userId: string, now = Date.now()): (AskedLink & Pick<LinkNote, "at" | "linkedAt">) | null {
  const { attemptId, address, userId: signedIn, at, linkedAt = null } = read<LinkNote>(local, LINK_SIGN_IN_KEY);
  const fresh = at !== undefined && at <= now && now - at < AUTH_ATTEMPT_TTL_MS;
  return attemptId && signedIn === userId && fresh ? { id: attemptId, address, at, linkedAt } : null;
}

const askedAt = (asked: WaitingLink): number => asked.expiresAt - AUTH_ATTEMPT_TTL_MS;

/** A reset has no attempt of its own, and its id is its address. So only the time that its page opened says which request it answers. */
function linkAnswers(link: NonNullable<ReturnType<typeof linkNote>>, asked: WaitingLink): boolean {
  return (link.id === asked.id && link.id !== link.address) || (link.linkedAt !== null && link.linkedAt >= askedAt(asked) && sameLink(link, asked));
}

/** Nobody is signed in here, so from now on what this tab holds is a guest's. */
export function noteGuestTab(session: WritableStorage | null, deviceOwner: string | null, lastChange: string | null, ended = false): void {
  const tab = readTab(session);
  if (tab.guestOf === undefined) note(session, { guestOf: deviceOwner ?? "", since: lastChange ?? "", ended });
  else if (ended && !tab.ended) note(session, { ended });
}

/** This tab was noted as a guest's, and no account has taken it since. */
export const isGuestTab = (session: ReadableStorage | null): boolean => readTab(session).guestOf !== undefined;

/** `userId` owned the device when this tab last had no account. */
export const isGuestTabOf = (session: ReadableStorage | null, userId: string): boolean => readTab(session).guestOf === userId;

/** An account came and went on this device after this tab's guest was here. */
export function guestTabIsFromBefore(session: ReadableStorage | null, lastChange: string | null): boolean {
  const { guestOf, since } = readTab(session);
  return guestOf !== undefined && since !== (lastChange ?? "");
}

/** The hash of the address goes with its attempt: after its hour, or when an account leaves the device. That link still works. */
export function forgetAttemptAddress(local: (WritableStorage & RemovableStorage) | null, departed = false, now = Date.now()): void {
  const { address, ...attempt } = read<AskedLink & { expiresAt: number }>(local, AUTH_ACTIVE_ATTEMPT_KEY);
  if (!address) return;
  try {
    if (!(Number(attempt.expiresAt) > now)) local?.removeItem(AUTH_ACTIVE_ATTEMPT_KEY);
    else if (departed) local?.setItem(AUTH_ACTIVE_ATTEMPT_KEY, JSON.stringify(attempt));
  } catch { /* The next page load tries again. */ }
}

export function noteTabAttempt(session: WritableStorage | null, id: string, expiresAt: number, address?: string): void {
  note(session, { attempt: { id, address, expiresAt } });
}

/** This tab last asked for that link, or for another one to the same address. */
export function tabAskedFor(session: ReadableStorage | null, asked: AskedLink): boolean {
  const { attempt } = readTab(session);
  return attempt !== undefined && sameLink(attempt, asked);
}

/** Whether `userId` came through `asked`, or through another link to its address. Null means that this tab cannot tell yet. */
export function linkSignedIn(local: ReadableStorage | null, session: ReadableStorage | null, asked: WaitingLink, userId: string): boolean | null {
  const link = linkNote(local, userId);
  if (link && linkAnswers(link, asked)) return true;
  // A note from before the request does not say how the account came this time.
  if (link && link.at >= askedAt(asked)) return false;
  return readTab(session).signedIn?.userId === userId ? false : null;
}

/** The attempt of the link that `userId` came through last. */
export const linkOf = (local: ReadableStorage | null, userId: string): string | null => linkNote(local, userId)?.id ?? null;

/** When `userId` last opened an emailed link here. */
export const linkOpenedAt = (local: ReadableStorage | null, userId: string): number | null => linkNote(local, userId)?.linkedAt ?? null;

export function noteTabSignIn(session: WritableStorage | null, accessToken: string, address?: string, now = Date.now()): void {
  const userId = tokenUserId(accessToken);
  if (userId) note(session, { signedIn: { userId, address, expiresAt: now + AUTH_ATTEMPT_TTL_MS } });
}

function madeBy(signedIn: TabRecord["signedIn"], userId: string, now: number): boolean {
  return signedIn?.userId === userId && signedIn.expiresAt > now;
}

/** `userId` signed in from this tab itself. A link that opened in another tab does not count. */
export function tabMadeSignIn(session: ReadableStorage | null, userId: string, now = Date.now()): boolean {
  return madeBy(readTab(session).signedIn, userId, now);
}

/** A sign-in that did not finish proves nothing. */
export function forgetTabSignIn(session: WritableStorage | null, accessToken: string): void {
  const { signedIn } = readTab(session);
  if (signedIn && signedIn.userId === tokenUserId(accessToken)) note(session, { signedIn: undefined });
}

/** True in the tab that a link opened, which holds none of the Plan it was asked for from. */
export function tabOpenedLink(session: ReadableStorage | null, attemptId: string | null): boolean {
  return attemptId !== null && readTab(session).opened?.id === attemptId;
}

/** Returns the way back. */
export function noteOpenedLink(session: WritableStorage | null, link: AskedLink): () => void {
  const { opened } = readTab(session);
  const visitor = opened?.visitor && opened.address === link.address || !tabAskedFor(session, link);
  note(session, { opened: { ...link, visitor } });
  return () => note(session, { opened });
}

/** This tab came here through a link of the guest with that address, and did not make their Plan. */
export function tabVisits(session: ReadableStorage | null, address: string | undefined): boolean {
  const { opened } = readTab(session);
  return address !== undefined && opened?.visitor === true && opened.address === address;
}

/** From now on only the account of that address keeps the Plan in this tab. */
export function notePlanOf(session: WritableStorage | null, address: string | undefined): void {
  note(session, { planOf: address });
}

export function noteShownPlanOf(session: WritableStorage | null, address: string | undefined): void {
  if (shownPlanOf(session) !== address) note(session, { shows: address });
}

export const shownPlanOf = (session: ReadableStorage | null): string | undefined => readTab(session).shows;

/** Written before the session is installed, so the tab that asked can read it when the account arrives. Returns the way back. */
export function noteLinkSignIn(
  local: (WritableStorage & RemovableStorage) | null, attemptId: string | null, accessToken: string, address?: string,
  linkedAt: number | null = Date.now(),
): () => void {
  const userId = tokenUserId(accessToken);
  if (!attemptId || !userId) return () => {};
  try {
    const before = local?.getItem(LINK_SIGN_IN_KEY) ?? null;
    local?.setItem(LINK_SIGN_IN_KEY, JSON.stringify({ attemptId, address, userId, at: Date.now(), linkedAt } satisfies LinkNote));
    return () => takeBackLinkSignIn(local, attemptId, before);
  } catch {
    // The tab that asked then treats the arrival as somebody else's.
    return () => {};
  }
}

/** After its hour the note proves nothing, so a page load removes it. */
export function forgetExpiredLinkSignIn(local: RemovableStorage | null, now = Date.now()): void {
  try {
    if (!local || local.getItem(LINK_SIGN_IN_KEY) === null) return;
    if (!(now - Number(read<LinkNote>(local, LINK_SIGN_IN_KEY).at) < AUTH_ATTEMPT_TTL_MS)) local.removeItem(LINK_SIGN_IN_KEY);
  } catch { /* The next page load tries again. */ }
}

/** A new request for `attemptId` starts without proof. */
export function forgetLinkSignIn(local: (WritableStorage & RemovableStorage) | null, attemptId: string): void {
  takeBackLinkSignIn(local, attemptId, null);
}

/** Takes back the note of `attemptId` and leaves `before`, the note that it replaced. */
function takeBackLinkSignIn(local: (WritableStorage & RemovableStorage) | null, attemptId: string, before: string | null): void {
  try {
    if (read<LinkNote>(local, LINK_SIGN_IN_KEY).attemptId !== attemptId) return;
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
  const { guestOf, ended, attempt, signedIn, shows, planOf = shows } = readTab(session);
  if (guestOf === undefined || (guestOf === userId && !ended)) return false;
  const link = linkNote(local, userId, now);
  if (planOf !== undefined) return !(madeBy(signedIn, userId, now) && signedIn?.address === planOf) && link?.address !== planOf;
  if (madeBy(signedIn, userId, now)) return false;
  if (!attempt || !(attempt.expiresAt > now)) return true;
  return !link || !linkAnswers(link, attempt);
}

/**
 * The guest of this tab is `userId`: they signed in here, or came through the link that this tab asked for.
 * The device's owner who comes back from another tab proves nothing about who typed here since.
 */
export function guestProvedToBe(local: ReadableStorage | null, session: ReadableStorage | null, userId: string, now = Date.now()): boolean {
  const { guestOf, attempt, signedIn } = readTab(session);
  if (guestOf === undefined || guestPlanIsSomebodyElses(local, session, userId, now)) return false;
  if (madeBy(signedIn, userId, now)) return true;
  const link = linkNote(local, userId, now);
  return Boolean(link && attempt && attempt.expiresAt > now && linkAnswers(link, attempt));
}

/** This tab asked for a link that can still be opened, so the proof for `userId` may be on its way. */
export function guestPlanAwaitsProof(local: ReadableStorage | null, session: ReadableStorage | null, userId: string, now = Date.now()): boolean {
  const { attempt } = readTab(session);
  return Boolean(attempt && attempt.expiresAt > now) && guestPlanIsSomebodyElses(local, session, userId, now);
}
