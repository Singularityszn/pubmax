"use client";

import CompactVenuePrice from "@/components/map/CompactVenuePrice";
import { listedPourDrinkLabel } from "@/lib/landingNonBeerEligibility";
import type { MapLensPrice } from "@/lib/mapExperienceLens";
import type { PubSuggestion } from "@/lib/mapSearchSuggest";
import { basePintSearchRows, onlyEuroPubs, type UkBasePubListRow } from "@/lib/mapVenueList";
import type { UkBasePub, UkBaseStreamStatus } from "@/lib/ukBasePubs";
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

type LocalPrices = {
  rows: readonly UkBasePubListRow[];
  pints: boolean;
  status: UkBaseStreamStatus;
  onSelect: (pub: UkBasePub) => void;
  clearFilters: () => void;
  clearLimit: () => void;
};

function resultChoices(rows: readonly SearchPriceResult[], banded: boolean, onSelect: (id: string) => void,
  local: LocalPrices | undefined, maxPence: number | null) {
  if (local) {
    if (!local.pints) return [];
    return basePintSearchRows(local.rows, maxPence).map(({ pub, priceLabel }) => ({
      id: pub.id, name: pub.name, description: pub.address, priceLabel, band: null, open: () => local.onSelect(pub),
    }));
  }
  return rows.map(({ venue, evidence }) => ({
    id: venue.id, name: venue.name, description: venueAreaLabel(venue), priceLabel: formatPrice(evidence.priceGbp),
    band: banded ? priceBand(evidence.priceGbp, priceBandAreaForVenue(venue.id, venue)) : null,
    open: () => onSelect(venue.id),
  }));
}

function localPriceMessage(local: LocalPrices | undefined, drink: string, limit: string, retry: boolean) {
  if (local && !local.pints) return drink === "pints" ? "Try a pint price or a pub name." : `We can’t compare ${drink} prices here yet.`;
  if (local?.status === "suspended") return "Your filters hide local pub prices.";
  if (local?.status === "zoom_required") return "Zoom in to see pub prices.";
  if (retry || local?.status === "unavailable") return `We couldn't load ${drink} prices.`;
  if (limit && local?.pints && onlyEuroPubs(local.rows)) return "Prices here are in euros. Clear the pound limit to compare them.";
  return limit ? `No prices for ${drink} ${limit} here.` : `No prices for ${drink} here.`;
}

/**
 * The answer to "guinness" or "under £5": the cheapest pubs for the drink the
 * search shows, each with its price. The evidence that qualifies a row stays
 * internal: the row never names a source or a date.
 */
export default function MapSearchPriceResults({ rows, local, laneLabel, beerLabel, loading = false, priceLimit, pintBudget, onRetry, banded, onSelectVenue, onCompare }: {
  rows: readonly SearchPriceResult[];
  local?: LocalPrices;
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
  const title = limit ? `${label} ${limit}` : `Cheapest ${drink}`;
  const head = local?.pints ? `${title} in this view` : title;
  const choices = resultChoices(rows, banded, onSelectVenue, local, searchBudgetPence(priceLimit, pintBudget?.maxPence ?? null));
  const retry = local ? undefined : onRetry;
  const waiting = local ? local.pints && local.status === "loading" : loading;
  const showPubs = local?.pints && local.status === "suspended" ? local.clearFilters : undefined;
  const clearLimit = local?.pints && limit && onlyEuroPubs(local.rows) ? local.clearLimit : useBudget ? pintBudget?.clear : undefined;
  const recovery = waiting ? undefined : retry ?? showPubs ?? clearLimit;
  const noPrices = localPriceMessage(local, drink, limit, Boolean(retry));
  return (<>
    <div role="group" aria-label={head} className="mapSearchSuggestGroup" data-map-search-price-results="">
      <p className="mapSearchSuggestGroupHead">
        <span>{head}</span>
      </p>
      {choices.length === 0 ? (
        <>
          <p className="mapSearchSuggestEmptyTitle mapSearchPriceResultsEmpty">
            {waiting ? "Checking prices…" : noPrices}
          </p>
          {recovery ? (
            <Button type="button" variant="secondary" onMouseDown={(event) => event.preventDefault()} onClick={recovery}>
              {retry ? "Retry" : showPubs ? "Clear filters" : "Clear price limit"}
            </Button>
          ) : null}
        </>
      ) : (
        choices.map(({ id, name, description, priceLabel, band, open }) => (
          <button
            key={id}
            type="button"
            className="mapSearchSuggestRow mapSearchPriceResult"
            onMouseDown={(event) => event.preventDefault()}
            onClick={open}
          >
            <span className="mapSearchSuggestRowMain">
              <span className="mapSearchSuggestRowName">{name}</span>
              {description ? <span className="mapSearchSuggestDescription">{description}</span> : null}
            </span>
            <span className="mapSearchSuggestMeta"><PriceBadge band={band}>{priceLabel}</PriceBadge></span>
          </button>
        ))
      )}
    </div>
    {!local && onCompare && rows.length > 0 ? (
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
