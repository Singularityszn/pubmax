import { linkOf } from "@/lib/guestPlanProof";
import { safeLocalStorage } from "@/lib/safeStorage";

// "Sign in" on the line of a Plan this browser saved with no account. The mark
// names that one Plan, and the account that signs in from the login that the
// tap opened takes it. Provider sign-in and emailed links replace the document,
// so only storage every tab shares can carry the mark. The mark ends when that
// login ends with nobody signed in, so the next person to sign in on this
// browser takes nothing.
//
// Any tab can sign an account in while that login is still open, so the mark
// also names the one attempt that the login started: its emailed link or its
// provider sign-in. An account that came any other way takes nothing. That
// covers a password and a code, which name no attempt: the Plan's page asks
// that account instead. The iPhone app's own sign-ins finish in this document
// and say which attempt they answered.
//
// A sign-in that the provider refuses comes back to the same login address, and
// AuthProvider takes its error out of the address before anybody can read it.
// So the address cannot tell that return from the login the tap opened. Memory
// can: a document that loads afresh has no tap in it.

const KEY = "pubmax:guest-plan-ask:v1";
const CHANGED = "pubmax:guest-plan-ask-changed";
/** The sign-in takes the Plan only when it ends within this time. */
const FRESH_MS = 15 * 60_000;

/** `attempt` is the emailed link or the provider sign-in that the login started. */
type GuestPlanAsk = { id: string; at: number; attempt?: string };

/** The Plan whose line was tapped in this document. */
let tappedHere: string | null = null;

/** The iPhone app finishes a sign-in inside this document, with no callback page to leave the link's note. */
let signedInHere: { attempt: string; userId: string } | null = null;

function read(): GuestPlanAsk | null {
  try {
    const ask = JSON.parse(safeLocalStorage()?.getItem(KEY) ?? "null") as GuestPlanAsk | null;
    return ask && typeof ask.id === "string" && typeof ask.at === "number" ? ask : null;
  } catch {
    return null;
  }
}

function write(ask: GuestPlanAsk | null): void {
  try {
    const storage = safeLocalStorage();
    if (ask) storage?.setItem(KEY, JSON.stringify(ask));
    else storage?.removeItem(KEY);
    window.dispatchEvent(new Event(CHANGED));
  } catch {
    // A browser that keeps nothing asks on the Plan's own page after the sign-in.
  }
}

/** The login that a Plan's "Sign in" line opens. */
export function guestPlanLoginHref(planId: string): string {
  return `/login?from=${encodeURIComponent(`/plan/${planId}`)}`;
}

/** "Sign in" on one Plan's line. Only this Plan goes to the account that signs in from that login. */
export function askToKeepGuestPlan(planId: string): void {
  tappedHere = planId;
  write({ id: planId, at: Date.now() });
}

/** The login that the Plan's line opened, in the document where the person tapped that line. */
function onItsLogin(ask: GuestPlanAsk, page: Pick<Location, "pathname" | "search">): boolean {
  return tappedHere === ask.id && page.pathname === "/login" && new URLSearchParams(page.search).get("from") === `/plan/${ask.id}`;
}

/**
 * An emailed link or a provider sign-in starts in this document. On the login
 * that the Plan's line opened, only this attempt takes the Plan from now on.
 * Anywhere else it is somebody's own sign-in, and the mark stays as it was.
 */
export function bindGuestPlanAsk(attempt: string): void {
  const ask = read();
  if (ask && onItsLogin(ask, window.location)) write({ ...ask, attempt });
}

/** The sign-in that `attempt` started installs `userId` in this document. `null` takes that back when it fails. */
export function noteGuestPlanSignIn(attempt: string, userId: string | null): void {
  signedInHere = userId ? { attempt, userId } : null;
}

/** The Plan whose line opened a sign-in, and whether `userId` came back through that sign-in, in time to take the Plan. */
export function guestPlanAsked(userId?: string, now = Date.now()): { id: string; proved: boolean } | null {
  const ask = read();
  if (!ask) return null;
  const came = userId && (signedInHere?.userId === userId ? signedInHere.attempt : linkOf(safeLocalStorage(), userId));
  return { id: ask.id, proved: !!ask.attempt && came === ask.attempt && now - ask.at < FRESH_MS };
}

/** The sign-in is over, with the Plan or without it. No later sign-in takes the Plan. */
export function endGuestPlanAsk(): void {
  if (read()) write(null);
}

/**
 * Call on a page where nobody is signed in. The sign-in is still under way only
 * on the login that the Plan's line opened, in the document where the person
 * tapped that line. Anywhere else the person left that login, or the sign-in
 * came back with nobody signed in.
 */
export function endGuestPlanAskOutsideItsLogin(page: Pick<Location, "pathname" | "search">): void {
  const ask = read();
  if (ask && !onItsLogin(ask, page)) write(null);
}

/** For useSyncExternalStore: the id of the Plan that is asked for, or "". */
export function readGuestPlanAskSnapshot(): string {
  return read()?.id ?? "";
}

export function subscribeGuestPlanAsk(onChange: () => void): () => void {
  window.addEventListener(CHANGED, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(CHANGED, onChange);
    window.removeEventListener("storage", onChange);
  };
}
