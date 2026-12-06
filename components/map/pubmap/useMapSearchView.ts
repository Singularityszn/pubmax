import { useMemo } from "react";

import type { Beer } from "@/lib/beers";
import { laneEvidenceFor } from "@/lib/cheaperNearby";
import type { MapLensPrice } from "@/lib/mapExperienceLens";
import { readMapSearchView, searchPriceResults, searchViewMatches, searchViewMatchIds } from "@/lib/mapSearchView";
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
  const favoriteBeerId = favoriteBeer?.id ?? null;
  const evidenceFor = useMemo(
    () => laneEvidenceFor(lensPrices, signals, zoneIndex, favoriteBeerId),
    [lensPrices, signals, zoneIndex, favoriteBeerId],
  );
  const matchIds = useMemo(() => searchViewMatchIds(matches, view, evidenceFor), [matches, view, evidenceFor]);
  const priceRows = useMemo(() => searchPriceResults(matches, view, evidenceFor), [matches, view, evidenceFor]);
  const frameVenues = useMemo(() => (matchIds ? queryVenues.filter((venue) => matchIds.has(venue.id)) : queryVenues), [matchIds, queryVenues]);
  const answered = useMemo(() => searchViewMatches(matches, view, evidenceFor), [matches, view, evidenceFor]);
  return { view, matches: answered, matchIds, priceRows, frameVenues };
}
