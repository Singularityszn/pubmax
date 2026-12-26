import { isNationalPubLinkId } from "@/lib/cityVenueIds";
import { isMapLensDrinkCategory } from "@/lib/drinks";
import { parseCityId } from "@/lib/cities";

const PRICE_CONTRIBUTION_INTENT_PARAM = "contribute";
const PRICE_CONTRIBUTION_INTENT_VALUE = "price";
type PriceContributionActions = {
  replaceUrl: (url: string) => void;
  showSignIn: () => void;
  openForm: () => void;
  abandon?: () => void;
};

/** Accept only map price forms that can reopen after sign-in. */
export function safePriceContributionReturnTo(raw: string | null | undefined): string | null {
  const match = /^(\/map(?:\/([a-z]+))?)\?([^#\\]*)$/.exec(raw ?? "");
  if (!match || (match[2] && !parseCityId(match[2]))) return null;
  const params = new URLSearchParams(match[3]);
  const keys = [...params.keys()];
  const venueId = params.get("sel");
  if (keys.length === 2 && params.get("contribute") === "price" &&
      venueId && isNationalPubLinkId(venueId)) {
    return `${match[1]}?sel=${venueId}&contribute=price`;
  }
  if (keys.length !== 3 || new Set(keys).size !== 3 || keys.some((key) => !["sel", "drink", "contribute"].includes(key))) return null;
  const drink = params.get("drink");
  if (!venueId || !/^[\w:-]{1,200}$/.test(venueId) || !isMapLensDrinkCategory(drink) || drink === "beer" || params.get("contribute") !== "price") return null;
  return `${match[1]}?${new URLSearchParams({ sel: venueId, drink, contribute: "price" })}`;
}

/** Build the return from the selected venue, never from arbitrary query keys. */
export function priceContributionSignInReturnTo(currentUrl: string, venueId: string): string | null {
  const url = parseUrl(currentUrl);
  if (!url || url.searchParams.getAll("drink").length > 1) return null;
  const drink = url.searchParams.get("drink");
  if (drink === null || drink === "beer") {
    const params = new URLSearchParams({ sel: venueId, contribute: "price" });
    return safePriceContributionReturnTo(`${url.pathname}?${params}`);
  }
  const params = new URLSearchParams({ sel: venueId, drink, contribute: "price" });
  return safePriceContributionReturnTo(`${url.pathname}?${params}`);
}

function parseUrl(input: string): URL | null {
  try {
    return new URL(input);
  } catch {
    return null;
  }
}

function relativeUrl(url: URL): string {
  return `${url.pathname}${url.search}${url.hash}`;
}

export function hasNonBeerPriceLens(input: string): boolean {
  const drink = parseUrl(input)?.searchParams.get("drink");
  return isMapLensDrinkCategory(drink) && drink !== "beer";
}

export function withPriceContributionIntent(input: string, venueId?: string): string {
  const url = parseUrl(input);
  if (!url) return input;
  if (venueId) url.searchParams.set("sel", venueId);
  url.searchParams.set(
    PRICE_CONTRIBUTION_INTENT_PARAM,
    PRICE_CONTRIBUTION_INTENT_VALUE,
  );
  return relativeUrl(url);
}

/**
 * Where "Log a price" goes from `from`: the map the reader is on, with its
 * city and drink kept, or `fallbackMapHref` (the remembered city's map) from
 * anywhere else. A one-pub log request or a typed figure is dropped, because
 * this asks which pub first.
 */
export function priceContributionMapHref(from: string, fallbackMapHref: string): string {
  const base = /^\/map(?:\/[^/?#]+)?(?:[?#]|$)/.test(from) ? from : fallbackMapHref;
  const url = new URL(base, "https://pubmaxxing.com");
  url.searchParams.delete("log");
  url.searchParams.delete("price");
  return withPriceContributionIntent(url.href);
}

export function withoutPriceContributionIntent(input: string): string {
  const url = parseUrl(input);
  if (!url) return input;
  url.searchParams.delete(PRICE_CONTRIBUTION_INTENT_PARAM);
  return relativeUrl(url);
}

export function hasPriceContributionIntent(input: string): boolean {
  const url = parseUrl(input);
  return (
    url?.searchParams.get(PRICE_CONTRIBUTION_INTENT_PARAM) ===
    PRICE_CONTRIBUTION_INTENT_VALUE
  );
}

export function runPriceContributionRequest({
  authConfigured,
  userPresent,
  venueId,
  currentUrl,
  actions,
}: {
  authConfigured: boolean;
  userPresent: boolean;
  venueId: string;
  currentUrl: string;
  actions: PriceContributionActions;
}): void {
  if (!authConfigured || userPresent) {
    actions.openForm();
    return;
  }
  actions.replaceUrl(withPriceContributionIntent(currentUrl, venueId));
  actions.showSignIn();
}

export function runPriceContributionReturn({
  authConfigured,
  authLoading,
  userPresent,
  venueId,
  requestedVenueId,
  currentUrl,
  actions,
}: {
  authConfigured: boolean;
  authLoading: boolean;
  userPresent: boolean;
  venueId: string;
  requestedVenueId: string | null;
  currentUrl: string;
  actions: PriceContributionActions;
}): void {
  if (authLoading) return;

  if (requestedVenueId && requestedVenueId !== venueId) {
    actions.replaceUrl(withoutPriceContributionIntent(currentUrl));
    actions.abandon?.();
    return;
  }

  if (!hasPriceContributionIntent(currentUrl)) return;

  if (authConfigured && !userPresent) {
    if (requestedVenueId === venueId) return;
    actions.showSignIn();
    return;
  }

  actions.replaceUrl(withoutPriceContributionIntent(currentUrl));
  actions.openForm();
}
