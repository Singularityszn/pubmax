import { safePriceContributionReturnTo } from "@/lib/priceContributionIntent";
import { safeSessionStorage, safeStorageRemove } from "@/lib/safeStorage";

export const PRICE_DRAFT_KEY = "pubmax.price-sign-in.claimed";

export function clearClaimedPriceDraft() {
  safeStorageRemove(safeSessionStorage(), PRICE_DRAFT_KEY);
}

// The browser-wide auth attempt carries the pending amount, including across
// email tabs. Only its successful callback can mint an account-bound draft.
export function claimPriceDraft(raw: string | undefined, cleanUrl: string, userId: string) {
  clearClaimedPriceDraft();
  if (!raw || !userId) return;
  try {
    const draft = JSON.parse(raw);
    const destination = safePriceContributionReturnTo(cleanUrl);
    if (!destination || destination !== draft.next) return;
    safeSessionStorage()?.setItem(PRICE_DRAFT_KEY, JSON.stringify({ ...draft, userId }));
  } catch {
    // A malformed or blocked draft must never interrupt authentication.
  }
}
