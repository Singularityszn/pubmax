import type { Route } from "next";

import { measureIsPint } from "@/lib/drinkMeasure";
import type { HeldPrice } from "@/lib/heldPrice";
import { pintDropDoorHref } from "@/lib/landingHero";
import { priceContributionSignInReturnTo } from "@/lib/priceContributionIntent";

/** The pint composer's door for this pub, on the map and under the drink that the reader is on. */
export function pintComposerReturn(venueId: string, price: string, location: string): Route {
  const typed = Number(price.replace(",", "."));
  const url = new URL(pintDropDoorHref(venueId, Number.isFinite(typed) && typed > 0 ? typed : undefined), "https://pubmaxxing.com");
  const source = new URL(location, url.origin);
  if (/^\/map\/[^/]+$/.test(source.pathname)) url.pathname = source.pathname;
  const drink = source.searchParams.get("drink");
  if (drink) url.searchParams.set("drink", drink);
  return `${url.pathname}${url.search}` as Route;
}

/** The amount that a composer link may carry. The link has no serving, so a half must wait for its own record. */
export function pintDoorPrice(held: Pick<HeldPrice, "priceGbp" | "serving"> | null): string {
  return held && measureIsPint(held.serving?.measure) ? held.priceGbp : "";
}

/** The quick price form's door for this pub. */
export function priceFormReturn(venueId: string, location: string): string {
  return priceContributionSignInReturnTo(new URL(location, "https://pubmaxxing.com").href, venueId) ?? "/map";
}
