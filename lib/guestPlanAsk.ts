import { safeLocalStorage } from "@/lib/safeStorage";

// "Sign in" on the line of a Plan this browser saved with no account. The mark
// names that one Plan, and the account that signs in from the login that the
// tap opened takes it. Provider sign-in and emailed links replace the document,
// so only storage every tab shares can carry the mark. The mark ends when that
// login ends with nobody signed in, so the next person to sign in on this
// browser takes nothing.

const KEY = "pubmax:guest-plan-ask:v1";
const CHANGED = "pubmax:guest-plan-ask-changed";
/** The sign-in takes the Plan only when it ends within this time. */
const FRESH_MS = 15 * 60_000;

type GuestPlanAsk = { id: string; at: number };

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
  write({ id: planId, at: Date.now() });
}

/** The Plan whose line opened a sign-in, and whether that sign-in is still in time to take it. */
export function guestPlanAsked(now = Date.now()): { id: string; inTime: boolean } | null {
  const ask = read();
  return ask ? { id: ask.id, inTime: now - ask.at < FRESH_MS } : null;
}

/** The sign-in is over, with the Plan or without it. No later sign-in takes the Plan. */
export function endGuestPlanAsk(): void {
  if (read()) write(null);
}

/**
 * Call on a page where nobody is signed in. The login that the Plan's line
 * opened is the only such page where the sign-in is still under way. On any
 * other page the person left that login, or the provider refused it.
 */
export function endGuestPlanAskOutsideItsLogin(page: Pick<Location, "pathname" | "search">): void {
  const ask = read();
  if (!ask) return;
  const params = new URLSearchParams(page.search);
  const underWay = page.pathname === "/login" && params.get("from") === `/plan/${ask.id}` && params.get("authError") !== "1";
  if (!underWay) write(null);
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
