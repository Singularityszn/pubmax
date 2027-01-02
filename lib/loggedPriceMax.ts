import { COMMUNITY_PRICE_MAX_GBP } from "@/lib/communityPrice";
import type { DrinkCategory } from "@/lib/drinks";
import { PINT_DROP_MAX_PRICE } from "@/lib/pintDropShared";

/** The most a logged price can be. Every beer price is also a Pint Drop, so it stops at the Pint Drop limit. */
export function loggedPriceMax(category: DrinkCategory): number {
  return category === "beer" ? PINT_DROP_MAX_PRICE : COMMUNITY_PRICE_MAX_GBP;
}
