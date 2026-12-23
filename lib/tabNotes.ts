// A browser can refuse a tab's storage while the device's storage works: full, blocked, or a getter that throws.
// The tab must still know that a guest is here, or an account that arrives reads what the guest typed.
// So a note about the guest that the tab cannot store stays in the memory of the page. A reload ends both.

type TabStorage = Pick<Storage, "getItem"> & Partial<Pick<Storage, "setItem">>;

const NO_STORAGE = {};
const refused = new WeakMap<object, Map<string, string>>();

export function readTabNote(session: TabStorage | null, key: string): string | null {
  const kept = refused.get(session ?? NO_STORAGE)?.get(key);
  if (kept !== undefined) return kept;
  try { return session?.getItem(key) ?? null; } catch { return null; }
}

export function writeTabNote(session: TabStorage | null, key: string, value: string): void {
  forgetTabNote(session, key);
  try {
    if (session?.setItem) return session.setItem(key, value);
  } catch { /* Kept below. */ }
  const page = session ?? NO_STORAGE;
  refused.set(page, (refused.get(page) ?? new Map<string, string>()).set(key, value));
}

/** Removes only what the page kept. The caller removes the stored note. */
export function forgetTabNote(session: object | null, key: string): void {
  refused.get(session ?? NO_STORAGE)?.delete(key);
}

type TypedWork = "plan" | "price";
const unstored = new Set<TypedWork>();

/** An open form holds something typed that the tab could not store. Only the fact is kept, never the words. */
export function noteUnstoredWork(kind: TypedWork, holds: boolean): void {
  if (holds) unstored.add(kind);
  else unstored.delete(kind);
}

export const holdsUnstoredWork = (kind: TypedWork): boolean => unstored.has(kind);
