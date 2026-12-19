import { safeLocalStorage, safeSessionStorage, safeStorageGet, safeStorageRemove } from "@/lib/safeStorage";

export const PRICE_DRAFT_KEY = "pubmax.price-sign-in";
const EMAIL_KEY = "pubmax.price-sign-in.email";

// A magic link may open in a different tab. Only the tab completing this
// attempt may recover the amount, even if the original tab also signs in.
export function stageEmailPriceDraft(attemptId: string, next: string | undefined) {
  const tab = safeSessionStorage();
  const shared = safeLocalStorage();
  const raw = safeStorageGet(tab, PRICE_DRAFT_KEY);
  if (!shared || !raw || !next) return;
  try {
    const draft = JSON.parse(raw);
    const params = new URL(next, window.location.origin).searchParams;
    if (params.get("contribute") !== "price" || params.get("sel") !== draft.venueId ||
        (params.get("drink") ?? "beer") !== draft.drinkCategory) return;
    shared.setItem(EMAIL_KEY, JSON.stringify({ attemptId, raw }));
    safeStorageRemove(tab, PRICE_DRAFT_KEY);
  } catch {
    // Leave the same-tab draft intact if shared storage is blocked.
  }
}

export function claimEmailPriceDraft(attemptId: string | null) {
  if (!attemptId) return;
  const shared = safeLocalStorage();
  const value = safeStorageGet(shared, EMAIL_KEY);
  if (!value) return;
  try {
    const handoff = JSON.parse(value);
    if (handoff.attemptId !== attemptId) return;
    shared?.removeItem(EMAIL_KEY);
    // The editor validates venue, category, age and amount before use.
    if (typeof handoff.raw === "string") safeSessionStorage()?.setItem(PRICE_DRAFT_KEY, handoff.raw);
  } catch {
    // A malformed or blocked draft must never interrupt authentication.
  }
}
