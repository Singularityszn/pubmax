"use client";

import type { useLocalBeerPrices } from "@/components/map/pubmap/useLocalBeerPrices";
import type { Beer } from "@/lib/beers";
import { formatMoneyPence } from "@/lib/formatGbp";
import CompactVenuePrice from "@/components/map/CompactVenuePrice";
import { listedPourDrinkLabel } from "@/lib/landingNonBeerEligibility";
import type { MapLensPrice } from "@/lib/mapExperienceLens";
import type { PubSuggestion } from "@/lib/mapSearchSuggest";
import { basePintSearchRows, onlyEuroPubs, type UkBasePubListRow } from "@/lib/mapVenueList";
import type { UkBasePub, UkBaseStreamStatus } from "@/lib/ukBasePubs";
import PriceBadge from "@/components/PriceBadge";
import { Button } from "@/components/ui/button";
import { searchBudgetPence, searchLimitLabel, type EuroLimit, type SearchPriceLimit, type SearchPriceResult } from "@/lib/mapSearchView";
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
  beer?: Beer | null;
  answer: ReturnType<typeof useLocalBeerPrices>;
  euroLimit?: EuroLimit | null;
  changeQuery: (query: string) => void;
  clearPoundLimit: () => void;
  status: UkBaseStreamStatus;
  onSelect: (pub: UkBasePub) => void;
  clearFilters: () => void;
};

type PintBudget = { maxPence: number; clear: () => void };

function priceSearchLimit(local: LocalPrices | undefined, typed: SearchPriceLimit | null, budget?: PintBudget) {
  const euro = local?.euroLimit;
  const maxPence = searchBudgetPence(typed, budget?.maxPence ?? null);
  const selected = local?.answer.euroBudget;
  if (!euro && local?.pints && selected?.maxCents != null) {
    return { maxPence, limit: `up to ${formatMoneyPence(selected.maxCents, "EUR")}`, clear: () => selected.change(null), conflict: false };
  }
  if (euro) {
    return {
      maxPence, limit: `${euro.kind} ${formatMoneyPence(euro.cents, "EUR")}`,
      clear: budget ? budget.clear : () => local.changeQuery(euro.without),
      conflict: maxPence !== null,
    };
  }
  const typedMax = searchBudgetPence(typed, null);
  const useBudget = budget && (typedMax === null || budget.maxPence < typedMax);
  const limit = useBudget ? searchLimitLabel({ kind: "up to", gbp: budget.maxPence / 100 })
    : typed ? searchLimitLabel(typed) : "";
  const clear = local?.pints && limit ? local.clearPoundLimit : useBudget ? budget.clear : undefined;
  return { maxPence, limit, clear, conflict: false };
}

function resultChoices(rows: readonly SearchPriceResult[], banded: boolean, onSelect: (id: string) => void,
  local: LocalPrices | undefined, maxPence: number | null, beerPrices?: ReadonlyMap<string, number> | null) {
  if (local) {
    if (!local.pints || (local.beer && !beerPrices)) return [];
    const euro = local.euroLimit;
    if (euro && maxPence !== null) return [];
    const max = euro ? euro.cents - (euro.kind === "under" ? 1 : 0) : maxPence;
    return basePintSearchRows(local.rows, max, euro ? "EUR" : undefined, beerPrices ?? undefined).map(({ pub, priceLabel }) => ({
      id: pub.id, name: pub.name, description: pub.address, priceLabel, band: null,
      open: () => local.onSelect(pub),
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
  if (local?.euroLimit && local.rows.length && local.rows.every(({ pub }) => !pub.currency)) return "Prices here are in pounds. Clear the euro limit to compare them.";
  if (!local?.euroLimit && !local?.answer.euroBudget && limit && local?.pints && onlyEuroPubs(local.rows)) return "Prices here are in euros. Clear the pound limit to compare them.";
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
  pintBudget?: PintBudget;
  onRetry?: () => void;
  /** The pint lane paints price bands. A drink lens does not. */
  banded: boolean;
  onSelectVenue: (id: string) => void;
  /** Puts the searched beer on the map, to compare its prices by distance and budget. */
  onCompare?: () => void;
}) {
  const beer = local?.answer;
  const { maxPence, limit, clear, conflict } = priceSearchLimit(local, priceLimit, pintBudget);
  const named = local?.pints ? local.beer?.label : beerLabel;
  const label = named ?? laneLabel;
  const drink = named ?? laneLabel.toLowerCase();
  const title = limit ? `${label} ${limit}` : `Cheapest ${drink}`;
  const head = local?.pints ? `${title} in this view` : title;
  const choices = resultChoices(rows, banded, onSelectVenue, local, maxPence, beer?.prices);
  const retry = local ? beer?.retry : onRetry;
  const waiting = local ? local.pints && (local.status === "loading" || beer?.waiting) : loading;
  const showPubs = local?.pints && local.status === "suspended" ? local.clearFilters : undefined;
  const recovery = waiting ? undefined : retry ?? showPubs ?? clear;
  const noPrices = conflict ? "Clear the pound limit to compare prices in euros."
    : localPriceMessage(local, drink, limit, Boolean(retry));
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
