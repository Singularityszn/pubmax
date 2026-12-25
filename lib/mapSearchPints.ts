import { BEERS, beerNamed, type Beer } from "@/lib/beers";
import { normalizeSearchText } from "@/lib/textSlug";

export function canSuggestPints({ cityId, includeLocalResults, drinkCategory }: {
  cityId: string;
  includeLocalResults?: boolean;
  drinkCategory?: string;
}) {
  return cityId === "london" && includeLocalResults !== false && (!drinkCategory || drinkCategory === "beer");
}

const featured = BEERS.filter(({ id }) => id === "guinness" || id === "peroni");

/** Exact beers get a price answer. Camden on its own is the place. */
export function mapSearchPints(query: string): Beer[] {
  if (!query.trim()) return featured;
  const typed = normalizeSearchText(query);
  if (typed.length < 2 || typed === "camden" || beerNamed(typed)) return [];
  return BEERS.filter(({ label, aliases }) =>
    [label, ...aliases ?? []].some((name) => normalizeSearchText(name).startsWith(typed)),
  ).slice(0, 5);
}
