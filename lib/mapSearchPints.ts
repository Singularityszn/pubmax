import { BEER_PLACE_ALIAS, BEERS, beerNamed, type Beer } from "@/lib/beers";
import { drinkSubtypeFromText } from "@/lib/drinkSubtypes";
import { pintQuestion, readMapSearchView } from "@/lib/mapSearchView";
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

/** Enter prefers a place. A lone beer is a shortcut, several need a choice. */
export function defaultSearchIndex(total: number, drinks: number): number {
  return total > drinks ? drinks : total === 1 ? 0 : -1;
}

/** Exact beers get a price answer. Camden on its own is the place. */
function prefixMatches(query: string): Beer[] {
  if (!query.trim()) return featured;
  const typed = normalizeSearchText(query);
  if (typed.length < 2 || beerNamed(typed)) return [];
  return BEERS.filter(({ label, aliases = [] }) => {
    if (aliases.includes(BEER_PLACE_ALIAS) && BEER_PLACE_ALIAS.startsWith(typed)) return false;
    return [label, ...aliases].some((name) => normalizeSearchText(name).startsWith(typed));
  }).slice(0, 5);
}

export function mapSearchPints(query: string | null, filters?: Parameters<typeof canSuggestPints>[0]): { drinks: Beer[]; heading?: string } {
  if (query === null) return { drinks: [] };
  const enabled = !filters || canSuggestPints(filters);
  const { style } = readMapSearchView(query);
  if (!style) return { drinks: enabled ? prefixMatches(query) : [] };
  const matches = BEERS.filter(({ label }) => drinkSubtypeFromText(label, "beer")?.id === `beer-${style}`);
  const name = style === "ipa" ? "IPA" : style;
  if (!enabled && matches.length && filters?.cityId === "london" && filters.includeLocalResults !== false) {
    const step = filters.allowPints === false ? "In Filters, choose All under Show me" : "Switch to Pints";
    return { drinks: [], heading: `${step} to compare ${name} prices.` };
  }
  const drinks = enabled ? matches : [];
  const heading = drinks.length ? `Compare ${name} prices` : `We can’t compare ${name} prices here yet.`;
  return { drinks, heading };
}

export function pintChoiceQuery(query: string, label: string): string {
  const view = readMapSearchView(query);
  return view.style ? pintQuestion(view, label) : label;
}
