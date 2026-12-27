// A browser can refuse a tab's storage while the device's storage works: full, blocked, or a getter that throws.
// It can also start to refuse while the page is open. The tab must still know that a guest is here, or an account
// that arrives reads what the guest typed. So the page keeps a copy of each note. A reload ends it.

type TabStorage = Pick<Storage, "getItem"> & Partial<Pick<Storage, "setItem">>;
/** `refused`: the tab's storage did not take this value, so what it holds is older. */
type PageCopy = { value: string; refused: boolean };

const copies = new WeakMap<object, Map<string, PageCopy>>();
// A getter that starts to throw leaves no storage to name, so the last one stands for this tab.
let tab: object = {};
const copiesOf = (session: object | null) => copies.get(session ?? tab);

function keepCopy(session: object | null, key: string, copy: PageCopy): void {
  tab = session ?? tab;
  copies.set(tab, (copiesOf(tab) ?? new Map<string, PageCopy>()).set(key, copy));
}

/** Unlike `safeStorageGet`, this tells a note that is not there from one that the browser refuses to read. */
export function readTabNote(session: TabStorage | null, key: string): string | null {
  const copy = copiesOf(session)?.get(key);
  if (!session || copy?.refused) return copy?.value ?? null;
  try {
    const value = session.getItem(key) ?? null;
    // A page that loaded again finds the note in storage, and needs its own copy before the browser refuses.
    if (value === null) forgetTabNote(session, key);
    else keepCopy(session, key, { value, refused: false });
    return value;
  } catch { return copy?.value ?? null; }
}

export function writeTabNote(session: TabStorage | null, key: string, value: string): void {
  let refused = true;
  try {
    if (session?.setItem) {
      session.setItem(key, value);
      refused = false;
    }
  } catch { /* The page's copy is the note. */ }
  keepCopy(session, key, { value, refused });
}

/** Removes only the page's copy. The caller removes the stored note. */
export function forgetTabNote(session: object | null, key: string): void {
  copiesOf(session)?.delete(key);
}

type TypedWork = "plan" | "price";
const typed = new Map<TypedWork, { stored: boolean }>();

/** Whether an open form holds something typed, and whether the tab could store it. The words are never kept here. */
export function noteTypedWork(kind: TypedWork, holds: boolean, stored = false): void {
  if (holds) typed.set(kind, { stored });
  else typed.delete(kind);
}

/** An open form holds something typed. */
export const holdsTypedWork = (kind: TypedWork): boolean => typed.has(kind);

/** An open form holds something typed that the tab's storage cannot show. */
export function holdsUnstoredWork(session: TabStorage | null, kind: TypedWork): boolean {
  const work = typed.get(kind);
  if (!work?.stored || !session) return work !== undefined;
  try { session.getItem(""); return false; } catch { return true; }
}
