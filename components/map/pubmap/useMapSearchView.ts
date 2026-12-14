import { useMemo } from "react";

import type { Beer } from "@/lib/beers";
import { laneEvidenceFor } from "@/lib/cheaperNearby";
import type { MapLensPrice } from "@/lib/mapExperienceLens";
import { mapSearchAnswer, readMapSearchView, searchAnswerMode } from "@/lib/mapSearchView";
import type { Venue } from "@/lib/venues";
import type { ZonePintIndex } from "@/lib/zones";

type Signals = ReadonlyMap<string, { latestContributorPrice: number | null; latestContributorAt?: number | null }>;

/**
 * What a search shows on the map: the pins it answers with (the rest dim) and,
 * for a drink or price question, the cheapest pubs with their dated figures.
 */
export function useMapSearchView({ query, matches, queryVenues, lensPrices, favoriteBeer, signals, zoneIndex }: {
  query: string;
  /** The pubs the query's name text and the other filters keep. */
  matches: Venue[];
  /** The drawn pins among those matches, which the camera frames. */
  queryVenues: Venue[];
  lensPrices: ReadonlyMap<string, MapLensPrice> | null;
  /** The favourite pint the pins print, if one is selected. */
  favoriteBeer: Beer | undefined;
  signals: Signals;
  zoneIndex: ZonePintIndex | null;
}) {
  const view = useMemo(() => readMapSearchView(query), [query]);
  const mode = searchAnswerMode(view);
  const favoriteBeerId = favoriteBeer?.id ?? null;
  const { matches: answered, matchIds, priceRows } = useMemo(
    () => mapSearchAnswer(matches, mode, laneEvidenceFor(lensPrices, signals, zoneIndex, favoriteBeerId)),
    [matches, mode, lensPrices, signals, zoneIndex, favoriteBeerId],
  );
  const frameVenues = useMemo(() => (matchIds ? queryVenues.filter((venue) => matchIds.has(venue.id)) : queryVenues), [matchIds, queryVenues]);
  return { view, matches: answered, matchIds, priceRows, frameVenues };
}
