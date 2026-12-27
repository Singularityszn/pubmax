import { BEERS } from "@/lib/beers";
import { venueRequirementsInText } from "@/lib/concierge/requirements";
import { NON_PINT_DRINK_RE } from "./requestPolicy";

export function namedPintSearch(text: string): boolean {
  if (!/\b(?:near|nearby|around|in|by|close to)\b/i.test(text)
      || !/£|\b(?:cheap\w*|pints?|round|price\w*|under|below|quid|pounds?)\b/i.test(text)
      || NON_PINT_DRINK_RE.test(text)
      || /\b(?:crawl|route|half|halves|bottles?|cans|mixed|ciders?|shots?|how much (?:at|is .* at))\b/i.test(text)) return false;
  const drinks = venueRequirementsInText(text).filter((item) => item.kind === "drink");
  const drink = drinks[0];
  if (drinks.length !== 1 || !drink || drink.excluded || drink.unclear || drink.match.by !== "brand" || drink.match.nonAlcoholic) return false;
  const id = drink.match.brand.id;
  return BEERS.some((beer) => beer.id === id);
}
