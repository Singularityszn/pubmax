import type { Route } from "next";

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

/** The quick price form's door for this pub. */
export function priceFormReturn(venueId: string, location: string): string {
  return priceContributionSignInReturnTo(new URL(location, "https://pubmaxxing.com").href, venueId) ?? "/map";
}
