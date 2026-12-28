import { GUEST_PLAN_DEVICE_LIMIT, GUEST_PLAN_DEVICE_WINDOW_MS } from "@/lib/guestPlan";
import { safeLocalStorage } from "@/lib/safeStorage";

// What this browser remembers about the Plans it saved with no account: their
// ids, names and end dates, whether their link went out, and what the person
// answered when asked to keep one. An id is already in the Plan's address, so none of this is
// a secret. The key to a Plan stays in its cookie.

const KEY = "pubmax:guest-plans:v1";
const CHANGED = "pubmax:guest-plans-changed";
/** As long as the member cookie lasts. After that this browser holds no key to claim with. */
const MAX_AGE_MS = 30 * 24 * 60 * 60_000;
/**
 * Every Plan one browser can save while its cookies last: 5 a day for 30 days.
 * A Plan must not fall off this list while its key still works, or the next
 * account to sign in here would take it without being asked.
 */
const KEEP = (GUEST_PLAN_DEVICE_LIMIT * MAX_AGE_MS) / GUEST_PLAN_DEVICE_WINDOW_MS;
/** A sign-in that starts from a Plan's own line takes that Plan when it ends within this time. */
const ASK_FRESH_MS = 15 * 60_000;

export type KeptGuestPlan = {
  id: string;
  at: number;
  title?: string;
  /** When the Plan stops answering. This browser forgets it then. */
  ends?: number;
  /** The link went out, so the account ask may show. */
  shared?: true;
  /** The person answered "Not now" for this Plan. */
  later?: true;
  /** When the person tapped "Sign in" on this Plan's own line. */
  asked?: number;
};

function read(now = Date.now()): KeptGuestPlan[] {
  try {
    const rows: unknown = JSON.parse(safeLocalStorage()?.getItem(KEY) ?? "[]");
    if (!Array.isArray(rows)) return [];
    return rows.filter((row): row is KeptGuestPlan => Boolean(row) && typeof row.id === "string" && typeof row.at === "number"
      && now - row.at < MAX_AGE_MS && !(row.ends <= now));
  } catch {
    return [];
  }
}

function write(rows: KeptGuestPlan[]): void {
  try {
    const storage = safeLocalStorage();
    if (rows.length) storage?.setItem(KEY, JSON.stringify(rows.slice(0, KEEP)));
    else storage?.removeItem(KEY);
    window.dispatchEvent(new Event(CHANGED));
  } catch {
    // A browser that keeps nothing still shares the link. It only misses the account ask and the way back.
  }
}

function change(planId: string, next: (row: KeptGuestPlan) => KeptGuestPlan | null): void {
  const rows = read();
  const row = rows.find((kept) => kept.id === planId);
  const changed = row ? next(row) : null;
  if (row && changed !== row) write(rows.flatMap((kept) => (kept !== row ? [kept] : changed ? [changed] : [])));
}

export function rememberGuestPlan(planId: string): void {
  const rows = read();
  if (!rows.some((row) => row.id === planId)) write([{ id: planId, at: Date.now() }, ...rows]);
}

/** What the Plan's own page read, so the way back can name the Plan and its line can say when it ends. */
export function describeGuestPlan(planId: string, title: string, ends: number | null): void {
  change(planId, (row) => (row.title === title && row.ends === (ends ?? undefined) ? row : { ...row, title, ends: ends ?? undefined }));
}

export function markGuestPlanShared(planId: string): void {
  change(planId, (row) => (row.shared ? row : { ...row, shared: true }));
}

/** "Not now" on one Plan's line. Every other Plan still asks. */
export function putOffGuestPlanAsk(planId: string): void {
  change(planId, (row) => (row.later ? row : { ...row, later: true }));
}

/** "Sign in" on one Plan's line. Only this Plan goes to the account that signs in next. */
export function askToKeepGuestPlan(planId: string): void {
  change(planId, (row) => ({ ...row, asked: Date.now() }));
}

export function forgetGuestPlan(planId: string): void {
  change(planId, () => null);
}

/** The sign-in ended without taking the Plan, so its line offers it again and no later sign-in takes it. */
export function endGuestPlanAsk(planId: string): void {
  change(planId, (row) => {
    const next = { ...row };
    delete next.asked;
    return next;
  });
}

/** The Plans whose own line started a sign-in. Only a sign-in that ends in time takes one. */
export function guestPlansAskedToKeep(now = Date.now()): { id: string; inTime: boolean }[] {
  return read(now).flatMap(({ id, asked }) => (asked === undefined ? [] : [{ id, inTime: now - asked < ASK_FRESH_MS }]));
}

export function keepsGuestPlan(planId: string): boolean {
  return read().some((row) => row.id === planId);
}

/** For useSyncExternalStore: the kept Plans as one string, which changes only when they do. */
export function readGuestPlansSnapshot(): string {
  return JSON.stringify(read());
}

export function subscribeGuestPlans(onChange: () => void): () => void {
  window.addEventListener(CHANGED, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(CHANGED, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function parseGuestPlans(snapshot: string): KeptGuestPlan[] {
  return snapshot ? JSON.parse(snapshot) as KeptGuestPlan[] : [];
}
