"use client";

import CompactVenuePrice from "@/components/map/CompactVenuePrice";
import { listedPourDrinkLabel } from "@/lib/landingNonBeerEligibility";
import type { MapLensPrice } from "@/lib/mapExperienceLens";
import type { PubSuggestion } from "@/lib/mapSearchSuggest";
import PriceBadge from "@/components/PriceBadge";
import { Button } from "@/components/ui/button";
import type { SearchPriceResult } from "@/lib/mapSearchView";
import { priceBand, priceBandAreaForVenue } from "@/lib/priceBand";
import { pintPriceCapFigure } from "@/lib/pintPriceCaps";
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
 * The answer to "guinness" or "under £5": pubs that pour the searched drink,
 * each with its price. The evidence that qualifies a row stays internal: the
 * row never names a source or a date. A cap is strict.
 */
export default function MapSearchPriceResults({ rows, laneLabel, beerLabel, loading = false, underGbp, banded, onSelectVenue, onCompare }: {
  rows: readonly SearchPriceResult[];
  /** "Pints", "Wine": the drink the search shows. */
  laneLabel: string;
  /** "Guinness": the one beer the rows price. */
  beerLabel?: string;
  loading?: boolean;
  underGbp: number | null;
  /** The pint lane paints price bands. A drink lens does not. */
  banded: boolean;
  onSelectVenue: (id: string) => void;
  /** Puts the searched beer on the map, to compare its prices by distance and budget. */
  onCompare?: () => void;
}) {
  const label = beerLabel ?? laneLabel;
  const drink = beerLabel ?? laneLabel.toLowerCase();
  const head = underGbp === null ? label : `${label} under ${pintPriceCapFigure(underGbp)}`;
  const empty = loading
    ? "Checking prices…"
    : underGbp === null
      ? `No ${drink} prices on this map yet.`
      : `No ${drink} under ${pintPriceCapFigure(underGbp)} yet.`;
  return (<>
    <div role="group" aria-label={head} className="mapSearchSuggestGroup" data-map-search-price-results="">
      <p className="mapSearchSuggestGroupHead">
        <span>{head}</span>
      </p>
      {rows.length === 0 ? (
        <p className="mapSearchSuggestEmptyTitle mapSearchPriceResultsEmpty">
          {empty}
        </p>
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
        Compare {label} across pubs
      </Button>
    ) : null}
  </>);
}
