"use client";

import PriceBadge from "@/components/PriceBadge";
import type { SearchPriceResult } from "@/lib/mapSearchView";
import { priceBand, priceBandAreaForVenue } from "@/lib/priceBand";
import { pintPriceCapFigure } from "@/lib/pintPriceCaps";
import { venueAreaLabel } from "@/lib/venueDisplay";
import { formatPrice } from "@/lib/venues";

/**
 * The answer to "guinness" or "under £5": the cheapest pubs for the drink the
 * search shows, each with its price. The evidence that qualifies a row stays
 * internal: the row never names a source or a date. A cap is strict.
 */
export default function MapSearchPriceResults({ rows, laneLabel, underGbp, banded, onSelectVenue }: {
  rows: readonly SearchPriceResult[];
  /** "Pints", "Wine": the drink the search shows. */
  laneLabel: string;
  underGbp: number | null;
  /** The pint lane paints price bands. A drink lens does not. */
  banded: boolean;
  onSelectVenue: (id: string) => void;
}) {
  const drink = laneLabel.toLowerCase();
  const head = underGbp === null ? `Cheapest ${drink}` : `${laneLabel} under ${pintPriceCapFigure(underGbp)}`;
  return (
    <div role="group" aria-label={head} className="mapSearchSuggestGroup" data-map-search-price-results="">
      <p className="mapSearchSuggestGroupHead">
        <span>{head}</span>
      </p>
      {rows.length === 0 ? (
        <p className="mapSearchSuggestEmptyTitle mapSearchPriceResultsEmpty">
          No {drink} logged under {pintPriceCapFigure(underGbp ?? 0)} yet.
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
  );
}
