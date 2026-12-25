"use client";

import { BEERS, beerNamed, type Beer } from "@/lib/beers";
import { normalizeSearchText } from "@/lib/textSlug";

const FEATURED_DRINK_IDS = ["guinness", "peroni"] as const;

export function mapSearchFieldPlaceholder(placeholder: string): string {
  if (placeholder === "Search") return "Pub, area or drink";
  return placeholder
    .replace("venues or areas", "pubs, areas or drinks")
    .replace("pubs or areas", "pubs, areas or drinks");
}

function beerLaneSearch(drinkCategory?: string): boolean {
  return !drinkCategory || drinkCategory === "beer";
}

function beerNames(beer: Beer): string[] {
  return [beer.label, ...(beer.aliases ?? [])].map(normalizeSearchText);
}

function featuredDrinkSuggestions(): Beer[] {
  return FEATURED_DRINK_IDS.flatMap((id) => {
    const beer = BEERS.find((row) => row.id === id);
    return beer ? [beer] : [];
  });
}

/** Prefix matches for a typed drink. An exact beer name belongs to the price answer. */
function typedDrinkSuggestions(query: string): Beer[] {
  const typed = normalizeSearchText(query);
  if (typed.length < 2 || beerNamed(typed) || typed === "camden") return [];
  return BEERS.filter((beer) => beerNames(beer).some((name) => name.startsWith(typed))).slice(0, 5);
}

export default function MapSearchDrinkSuggestions({
  query,
  drinkCategory,
  cityId,
  onPick,
}: {
  query: string;
  drinkCategory?: string;
  cityId: string;
  onPick: (label: string) => void;
}) {
  if (cityId !== "london" || !beerLaneSearch(drinkCategory)) return null;
  const drinks = query.trim() ? typedDrinkSuggestions(query) : featuredDrinkSuggestions();
  if (drinks.length === 0) return null;
  return (
    <div className="mapSearchDrinkSuggest" role="group" aria-label="Pints">
      <p className="mapSearchSuggestGroupHead">
        <span>Pints</span>
      </p>
      {drinks.map((beer) => (
        <button
          key={beer.id}
          type="button"
          className="mapSearchSuggestRow mapSearchDrinkSuggestRow"
          aria-label={beer.label}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onPick(beer.label)}
        >
          <span className="mapSearchSuggestRowMain">
            <span className="mapSearchSuggestRowName">{beer.label}</span>
            <span className="mapSearchSuggestBorough">Pint</span>
          </span>
        </button>
      ))}
    </div>
  );
}
