import { safeSessionStorage, safeStorageGet } from "@/lib/safeStorage";

/** Session storage: this account's own mark in this tab. Every sign-out and account change sweeps it. */
export const SAVED_CRAWLS_TAB_KEY = "pubmax:saved-crawls-tab:v1";
const ENTRY_KEY = "pubmaxSavedCrawls";

/** Where a person was in their saved crawls: the page, and the row they opened on it. */
type SavedCrawlsPlace = { offset: number; row: number | null };

function tabMark(accountId: string): string | null {
  const [owner, mark] = (safeStorageGet(safeSessionStorage(), SAVED_CRAWLS_TAB_KEY) ?? "").split(" ");
  return owner === accountId && mark ? mark : null;
}

/** The history entry holds two numbers and the mark. It never names the account or a crawl. */
export function keepSavedCrawlsPlace(accountId: string, place: SavedCrawlsPlace): void {
  const mark = tabMark(accountId) ?? Math.random().toString(36).slice(2);
  try {
    safeSessionStorage()?.setItem(SAVED_CRAWLS_TAB_KEY, `${accountId} ${mark}`);
    window.history.replaceState({ ...window.history.state, [ENTRY_KEY]: { mark, ...place } }, "");
  } catch {
    // Back then opens the first page.
  }
}

export function readSavedCrawlsPlace(accountId: string): SavedCrawlsPlace | null {
  const held: Partial<SavedCrawlsPlace & { mark: string }> | undefined = window.history.state?.[ENTRY_KEY];
  if (!held?.mark || held.mark !== tabMark(accountId)) return null;
  const { offset, row } = held;
  if (!Number.isSafeInteger(offset) || offset! < 0) return null;
  return { offset: offset!, row: Number.isSafeInteger(row) ? row! : null };
}
