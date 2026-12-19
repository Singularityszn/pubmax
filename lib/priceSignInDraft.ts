import { validateCommunityPrice } from "@/lib/communityPrice";
import type { DrinkCategory } from "@/lib/drinks";
import { safeSessionStorage } from "@/lib/safeStorage";
import { PRICE_DRAFT_KEY as KEY } from "@/lib/priceDraftHandoff";

const TTL = 15 * 60_000;

export function keepPriceForSignIn(venueId: string, drinkCategory: DrinkCategory, priceGbp: string) {
  const storage = safeSessionStorage();
  try {
    storage?.removeItem(KEY);
    if (!validateCommunityPrice({ venueId, drinkCategory, priceGbp }).ok) return;
    storage?.setItem(KEY, JSON.stringify({ venueId, drinkCategory, priceGbp, created: Date.now() }));
  } catch {
    // A blocked store must never block sign-in.
  }
}

export function takePriceAfterSignIn(venueId: string, drinkCategory: DrinkCategory): string | null {
  const storage = safeSessionStorage();
  try {
    const raw = storage?.getItem(KEY);
    if (!raw) return null;
    storage?.removeItem(KEY);
    const draft = JSON.parse(raw);
    const age = Date.now() - draft.created;
    if (draft.venueId !== venueId || draft.drinkCategory !== drinkCategory ||
        !Number.isFinite(age) || age < 0 || age >= TTL || typeof draft.priceGbp !== "string" ||
        !/^[\d.,]{1,6}$/.test(draft.priceGbp)) return null;
    return validateCommunityPrice(draft).ok ? draft.priceGbp : null;
  } catch {
    return null;
  }
}
