import { safeLocalStorage } from "@/lib/safeStorage";

// What this browser remembers about the Plans it saved with no account: their
// ids and whether their link went out. An id is already in the Plan's address,
// so none of this is a secret. The key to a Plan stays in its cookie.

const KEY = "pubmax:guest-plans:v1";
const ASK_DISMISSED_KEY = "pubmax:guest-plan-ask-dismissed:v1";
const CHANGED = "pubmax:guest-plans-changed";
const KEEP = 12;
/** As long as the member cookie lasts. After that this browser holds no key to claim with. */
const MAX_AGE_MS = 30 * 24 * 60 * 60_000;

type Kept = { id: string; at: number; shared?: true };

function read(now = Date.now()): Kept[] {
  try {
    const rows: unknown = JSON.parse(safeLocalStorage()?.getItem(KEY) ?? "[]");
    if (!Array.isArray(rows)) return [];
    return rows.filter((row): row is Kept => Boolean(row) && typeof row.id === "string" && typeof row.at === "number" && now - row.at < MAX_AGE_MS);
  } catch {
    return [];
  }
}

function write(rows: Kept[]): void {
  try {
    const storage = safeLocalStorage();
    if (rows.length) storage?.setItem(KEY, JSON.stringify(rows.slice(0, KEEP)));
    else storage?.removeItem(KEY);
    window.dispatchEvent(new Event(CHANGED));
  } catch {
    // A browser that keeps nothing still shares the link. It only misses the account ask and the automatic claim.
  }
}

export function rememberGuestPlan(planId: string): void {
  const rows = read();
  if (!rows.some((row) => row.id === planId)) write([{ id: planId, at: Date.now() }, ...rows]);
}

export function markGuestPlanShared(planId: string): void {
  const rows = read();
  const kept = rows.find((row) => row.id === planId);
  if (kept && !kept.shared) write(rows.map((row) => (row.id === planId ? { ...row, shared: true } : row)));
}

export function forgetGuestPlan(planId: string): void {
  const rows = read();
  if (rows.some((row) => row.id === planId)) write(rows.filter((row) => row.id !== planId));
}

export function dismissGuestPlanAsk(): void {
  try {
    safeLocalStorage()?.setItem(ASK_DISMISSED_KEY, "1");
    window.dispatchEvent(new Event(CHANGED));
  } catch {
    // The ask comes back on the next visit when the browser keeps nothing.
  }
}

/** For useSyncExternalStore: the kept ids, a `+` after each one whose link went out, and `!` when the ask was dismissed. */
export function readGuestPlansSnapshot(): string {
  let dismissed = false;
  try {
    dismissed = safeLocalStorage()?.getItem(ASK_DISMISSED_KEY) === "1";
  } catch {
    dismissed = false;
  }
  return `${dismissed ? "!" : ""}${read().map((row) => `${row.id}${row.shared ? "+" : ""}`).join(",")}`;
}

export function subscribeGuestPlans(onChange: () => void): () => void {
  window.addEventListener(CHANGED, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(CHANGED, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function parseGuestPlans(snapshot: string): { askDismissed: boolean; ids: string[]; shared: (planId: string) => boolean; kept: (planId: string) => boolean } {
  const askDismissed = snapshot.startsWith("!");
  const rows = (askDismissed ? snapshot.slice(1) : snapshot).split(",").filter(Boolean);
  const ids = rows.map((row) => row.replace(/\+$/, ""));
  return { askDismissed, ids, shared: (planId) => rows.includes(`${planId}+`), kept: (planId) => ids.includes(planId) };
}
