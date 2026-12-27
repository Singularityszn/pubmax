"use client";

import { memo, useContext, useEffect, useId, useState } from "react";

import DiscoveryIntentChoices from "@/components/discovery/DiscoveryIntentChoices";
import UkPriceTotalsLine from "@/components/UkPriceTotalsLine";
import { lazyPanel, SEARCH_CHUNK_RELOAD_KEY } from "@/components/map/lazyPanel";
import { UkPriceTotalsContext } from "@/components/map/mapPricesReadContext";
import type { MapSearchSuggestProps, SearchFieldBinding } from "@/components/map/MapSearchSuggest";
import MapSearchStatus from "@/components/map/MapSearchStatus";
import MapSearchDrinkSuggestions, { mapSearchFieldPlaceholder } from "@/components/map/MapSearchDrinkSuggestions";
import { useMapSearchInput, useMapSearchKeyboard, usePendingMapEnter } from "@/components/map/useMapSearchKeyboard";
import { SearchField } from "@/components/ui/search-field";
import type { Beer } from "@/lib/beers";
import { canSuggestPints, mapSearchPints, pintChoiceQuery, PINT_SEARCH_LABEL } from "@/lib/mapSearchPints";
import { trackEvent } from "@/lib/analytics";
import type { MapSearchIndexResult } from "@/lib/mapSearchIndex";
import { discardBody } from "@/lib/responseBody";

import "@/components/map/mapSearchSuggest.css";

const Suggestions = memo(lazyPanel(
  () => import("@/components/map/MapSearchSuggest"),
  "Search did not open. Check your signal.",
  null, SEARCH_CHUNK_RELOAD_KEY,
));

type Match = Extract<MapSearchIndexResult, { kind: "venue" }>;
const EMPTY: Match[] = [];

function londonMatches(data: unknown): Match[] {
  if (!data || typeof data !== "object" || !("results" in data) || !Array.isArray(data.results)) return EMPTY;
  return data.results.slice(0, 6).flatMap((row) => {
    if (typeof row?.href !== "string" || typeof row.name !== "string" || typeof row.area !== "string") return [];
    const id = /^\/map\?sel=(venue-[a-z0-9]+)$/.exec(row.href)?.[1];
    if (!id) return [];
    return [{ kind: "venue", cityId: "london", id, name: row.name, area: row.area,
      hasPintPrice: row.hasPintPrice === true,
      ...(typeof row.qualifier === "string" && { street: row.qualifier }) }];
  });
}

function useOpeningMatches(query: string, enabled: boolean) {
  const [answer, setAnswer] = useState<{ query: string; rows: Match[] }>();
  useEffect(() => {
    if (!enabled || query.length < 2 || query.length > 80) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const params = new URLSearchParams({ opening: "1", pints: "1", q: query });
        const response = await fetch(`/api/map-search?${params}`, {
          priority: "high", signal: controller.signal, credentials: "omit", referrerPolicy: "no-referrer",
        });
        if (!response.ok) return discardBody(response);
        const rows = londonMatches(await response.json());
        if (!controller.signal.aborted) setAnswer({ query, rows });
      } catch { /* The full index still answers. */ }
    }, 100);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [enabled, query]);
  return answer?.query === query ? answer.rows : EMPTY;
}

// The phone field stays mounted when the full suggestions take over, including
// during composition. The desktop toolbar still loads the whole panel together.
export default function MobileMapSearch(props: MapSearchSuggestProps) {
  const { id, onClose, cityId, placeholder } = props;
  const input = useMapSearchInput(props.query, props.onQueryChange);
  const { inputQuery: query, onQueryChange } = input;
  const [binding, bind] = useState<SearchFieldBinding | null>(null);
  const [choice, setChoice] = useState<string | null>(null);
  const pendingEnter = usePendingMapEnter();
  const priceTotals = useContext(UkPriceTotalsContext);
  const listId = useId();
  const pints = canSuggestPints(props);
  const london = pints && !props.priceResults;
  // A new ranking must never change the pub under a finger or a keyboard highlight.
  const choosing = london && choice === query;
  const field = choosing ? null : binding;
  const { drinks, heading } = mapSearchPints(!field && !props.priceResults ? query : null, props);
  const opening = useOpeningMatches(query.trim(), !field && london && !heading);
  const rows = london && !field ? [...drinks, ...opening] : [];
  const select = (row?: Match | Beer) => {
    if (!row) return;
    if ("label" in row) {
      setChoice(null);
      onQueryChange(pintChoiceQuery(query, row.label));
      return;
    }
    trackEvent("map_search_jump");
    props.onSelectVenue(row.id, row.cityId);
  };
  const keys = useMapSearchKeyboard({
    mode: "overlay", query,
    // Drink suggestions already match the text in the field while the map catches up.
    querySettled: drinks.length > 0 || query === props.query,
    // Only the full index can rule out a pub or place outside London for a beer prefix.
    searchIndexLoading: !field && !choosing && (drinks.length > 0 || opening.length !== 1),
    defaultItem: opening[0],
    items: rows, itemKey: (row) => row.id, disabled: !!field, activate: select, onClose, setToolbarFocused: () => {}, pendingEnter,
  });
  return (
    <div className="mapSearchSuggest mapSearchSuggest--overlay">
      <DiscoveryIntentChoices surface="explore-search" cityId={cityId} />
      <SearchField
        id={id} value={query} label={pints ? PINT_SEARCH_LABEL : undefined} placeholder={mapSearchFieldPlaceholder(placeholder, pints)} autoFocus role="combobox" aria-autocomplete="list"
        aria-expanded={rows.length > 0}
        aria-controls={rows.length ? listId : undefined}
        aria-activedescendant={keys.safeActive >= 0 ? `${listId}-${keys.safeActive}` : undefined}
        aria-busy={!rows.length}
        onKeyDown={(event) => {
          if (rows.length && (event.key === "ArrowDown" || event.key === "ArrowUp")) setChoice(query);
          keys.handleKeyDown(event);
        }}
        onBlur={keys.cancelPendingEnter}
        onChange={(next) => { setChoice(null); keys.chooseActiveIndex(-1); onQueryChange(next); }}
        {...field?.input}
      />
      {!query.trim() && !props.priceResults ? <UkPriceTotalsLine totals={priceTotals} className="mapSearchSuggestTotals" /> : null}
      {heading && !drinks.length ? (
        <div className="mapSearchSuggestPanel"><p className="mapSearchSuggestEmpty" role="status">{heading}</p></div>
      ) : rows.length > 0 ? (
        <div className="mapSearchSuggestPanel">
          <div className="mapSearchSuggestScroll" role="listbox" id={listId} aria-label="London search results"
            onPointerDown={() => setChoice(query)}
            onPointerCancel={() => setChoice(null)}
            onPointerUp={() => requestAnimationFrame(() => setChoice(null))}>
            <MapSearchDrinkSuggestions drinks={drinks} heading={heading} optionId={(index) => `${listId}-${index}`} active={keys.safeActive}
              highlight={keys.chooseActiveIndex} onPick={select} />
            {opening.map((row, offset) => {
              const index = drinks.length + offset;
              return (
                <div key={row.id} id={`${listId}-${index}`} role="option" data-venue-id={row.id}
                  aria-selected={keys.safeActive === index}
                  className={`mapSearchSuggestRow${keys.safeActive === index ? " isActive" : ""}`}
                  onMouseDown={(event) => event.preventDefault()} onClick={() => select(row)}>
                  <span className="mapSearchSuggestRowMain">
                    <span className="mapSearchSuggestRowName">{row.name}</span>
                    <span className="mapSearchSuggestBorough">{[row.area, row.street].filter(Boolean).join(" · ")}</span>
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
      {!choosing ? <Suggestions {...props} {...input} bindField={bind} pendingEnter={pendingEnter} openingMatches={london ? opening : EMPTY} /> : null}
      <MapSearchStatus message={field?.liveAnnouncement ?? ""} />
    </div>
  );
}
