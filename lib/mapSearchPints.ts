import { BEER_PLACE_ALIAS, BEERS, beerNamed, type Beer } from "@/lib/beers";
import { normalizeSearchText } from "@/lib/textSlug";

export const PINT_SEARCH_LABEL = "Search pubs, areas or drinks";

export function canSuggestPints({ cityId, includeLocalResults, drinkCategory, allowPints }: {
  cityId: string;
  includeLocalResults?: boolean;
  drinkCategory?: string;
  allowPints?: boolean;
}) {
  return allowPints !== false && cityId === "london" && includeLocalResults !== false && (!drinkCategory || drinkCategory === "beer");
}

const featured = BEERS.filter(({ id }) => id === "guinness" || id === "peroni");

/** Exact beers get a price answer. Camden on its own is the place. */
export function mapSearchPints(query: string): Beer[] {
  if (!query.trim()) return featured;
  const typed = normalizeSearchText(query);
  if (typed.length < 2 || beerNamed(typed)) return [];
  return BEERS.filter(({ label, aliases = [] }) => {
    if (aliases.includes(BEER_PLACE_ALIAS) && BEER_PLACE_ALIAS.startsWith(typed)) return false;
    return [label, ...aliases].some((name) => normalizeSearchText(name).startsWith(typed));
  }).slice(0, 5);
}
