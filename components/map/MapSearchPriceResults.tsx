"use client";

import CompactVenuePrice from "@/components/map/CompactVenuePrice";
import { listedPourDrinkLabel } from "@/lib/landingNonBeerEligibility";
import type { MapLensPrice } from "@/lib/mapExperienceLens";
import type { PubSuggestion } from "@/lib/mapSearchSuggest";
import PriceBadge from "@/components/PriceBadge";
import { Button } from "@/components/ui/button";
import { searchBudgetPence, searchLimitLabel, type SearchPriceLimit, type SearchPriceResult } from "@/lib/mapSearchView";
import { priceBand, priceBandAreaForVenue } from "@/lib/priceBand";
import { venueAreaLabel } from "@/lib/venueDisplay";
import { formatPrice } from "@/lib/venues";

export function MapSearchVenueMeta({ price, drinkCategory, pub, distance }: {
  price?: MapLensPrice;
  drinkCategory?: string;
  pub?: PubSuggestion;
  distance?: string;
}) {
  const selected = price && price.category === drinkCategory && drinkCategory !== "beer" ? price : null;
  if (!selected && !pub?.priceLabel && !distance) return null;
  const label = selected?.drinkLabel
    ? listedPourDrinkLabel({ drink: selected.drinkLabel, servingSize: selected.servingSize ?? null })
    : selected?.categoryLabel;
  return (
    <span className="mapSearchSuggestMeta">
      {selected ? (
        <span className="mapSearchSuggestPrice">
          <span>{formatPrice(selected.priceGbp)} {label}</span>
        </span>
      ) : pub?.priceLabel ? (
        <CompactVenuePrice
          priceLabel={drinkCategory && drinkCategory !== "beer" && !pub.anchor ? `${pub.priceLabel} Pint` : pub.priceLabel}
          anchor={pub.anchor}
          className="mapSearchSuggestPrice"
        />
      ) : null}
      {distance ? <span className="mapSearchSuggestDistance">{distance}</span> : null}
    </span>
  );
}

/**
 * The answer to "guinness" or "under £5": the cheapest pubs for the drink the
 * search shows, each with its price. The evidence that qualifies a row stays
 * internal: the row never names a source or a date.
 */
export default function MapSearchPriceResults({ rows, laneLabel, beerLabel, loading = false, priceLimit, pintBudget, onRetry, banded, onSelectVenue, onCompare }: {
  rows: readonly SearchPriceResult[];
  /** "Pints", "Wine": the drink the search shows. */
  laneLabel: string;
  /** "Guinness": the one beer the rows price. */
  beerLabel?: string;
  loading?: boolean;
  priceLimit: SearchPriceLimit | null;
  pintBudget?: { maxPence: number; clear: () => void };
  onRetry?: () => void;
  /** The pint lane paints price bands. A drink lens does not. */
  banded: boolean;
  onSelectVenue: (id: string) => void;
  /** Puts the searched beer on the map, to compare its prices by distance and budget. */
  onCompare?: () => void;
}) {
  const label = beerLabel ?? laneLabel;
  const drink = beerLabel ?? laneLabel.toLowerCase();
  const max = pintBudget && pintBudget.maxPence / 100;
  const typedMax = searchBudgetPence(priceLimit, null);
  const useBudget = max !== undefined && (typedMax === null || max < typedMax / 100);
  const limit = useBudget ? searchLimitLabel({ kind: "up to", gbp: max }) : priceLimit ? searchLimitLabel(priceLimit) : "";
  const head = limit ? `${label} ${limit}` : `Cheapest ${drink}`;
  const recovery = loading ? undefined : onRetry ?? (useBudget ? pintBudget?.clear : undefined);
  const empty = limit ? `No prices for ${drink} ${limit} here.` : `No prices for ${drink} here.`;
  return (<>
    <div role="group" aria-label={head} className="mapSearchSuggestGroup" data-map-search-price-results="">
      <p className="mapSearchSuggestGroupHead">
        <span>{head}</span>
      </p>
      {rows.length === 0 ? (
        <>
          <p className="mapSearchSuggestEmptyTitle mapSearchPriceResultsEmpty">
            {loading ? "Checking prices…" : onRetry ? `We couldn't load ${drink} prices.` : empty}
          </p>
          {recovery ? (
            <Button type="button" variant="secondary" onMouseDown={(event) => event.preventDefault()} onClick={recovery}>
              {onRetry ? "Retry" : "Clear price limit"}
            </Button>
          ) : null}
        </>
      ) : (
        rows.map(({ venue, evidence }) => (
          <button
            key={venue.id}
            type="button"
            className="mapSearchSuggestRow mapSearchPriceResult"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onSelectVenue(venue.id)}
          >
            <span className="mapSearchSuggestRowMain">
              <span className="mapSearchSuggestRowName">{venue.name}</span>
              <span className="mapSearchSuggestDescription">
                {venueAreaLabel(venue)}
              </span>
            </span>
            <span className="mapSearchSuggestMeta">
              <PriceBadge band={banded ? priceBand(evidence.priceGbp, priceBandAreaForVenue(venue.id, venue)) : null}>
                {formatPrice(evidence.priceGbp)}
              </PriceBadge>
            </span>
          </button>
        ))
      )}
    </div>
    {onCompare && rows.length > 0 ? (
      <Button type="button" variant="secondary" className="w-full" onMouseDown={(event) => event.preventDefault()} onClick={() => {
        // The desktop results stay open while the search field has the focus, and they cover the compared pins.
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        onCompare();
      }}>
        Compare {drink} on the map
      </Button>
    ) : null}
  </>);
}
