import { validateCommunityPrice } from "@/lib/communityPrice";
import type { DrinkCategory } from "@/lib/drinks";
import { safePriceContributionReturnTo } from "@/lib/priceContributionIntent";
import { safeSessionStorage } from "@/lib/safeStorage";
import { PRICE_DRAFT_KEY as KEY } from "@/lib/priceDraftHandoff";

const TTL = 15 * 60_000;

function matches(next: string, venueId: string, drinkCategory: DrinkCategory): boolean {
  const params = new URL(next, "https://pubmax.invalid").searchParams;
  return params.get("sel") === venueId && (params.get("drink") ?? "beer") === drinkCategory;
}

export function priceDraftForSignIn(venueId: string, drinkCategory: DrinkCategory, priceGbp: string, target: string | null) {
  const next = safePriceContributionReturnTo(target);
  if (!next || !matches(next, venueId, drinkCategory) ||
      !validateCommunityPrice({ venueId, drinkCategory, priceGbp }).ok) return undefined;
  return JSON.stringify({ venueId, drinkCategory, priceGbp, created: Date.now(), next });
}

export function takePriceAfterSignIn(venueId: string, drinkCategory: DrinkCategory, userId: string): string | null {
  const storage = safeSessionStorage();
  try {
    const raw = storage?.getItem(KEY);
    if (!raw) return null;
    storage?.removeItem(KEY);
    const draft = JSON.parse(raw);
    const age = Date.now() - draft.created;
    if (!userId || draft.userId !== userId || !Number.isSafeInteger(draft.created) ||
        !safePriceContributionReturnTo(draft.next) || !matches(draft.next, venueId, drinkCategory) ||
        draft.venueId !== venueId || draft.drinkCategory !== drinkCategory ||
        !Number.isFinite(age) || age < 0 || age >= TTL || typeof draft.priceGbp !== "string" ||
        !/^[\d.,]{1,6}$/.test(draft.priceGbp)) return null;
    return validateCommunityPrice(draft).ok ? draft.priceGbp : null;
  } catch {
    return null;
  }
}
