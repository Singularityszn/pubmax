import { useMemo } from "react";

import type { Beer } from "@/lib/beers";
import { laneEvidenceFor } from "@/lib/cheaperNearby";
import { useSearchedBeerPrices } from "@/components/map/pubmap/useSearchedBeerPrices";
import type { MapLensPrice } from "@/lib/mapExperienceLens";
import { mapSearchAnswer, readMapSearchView, searchAnswerMode, type SearchPriceResult } from "@/lib/mapSearchView";
import type { CityId } from "@/lib/cities";
import type { Venue } from "@/lib/venues";
import type { ZonePintIndex } from "@/lib/zones";

const NO_ROWS: SearchPriceResult[] = [];

type Signals = ReadonlyMap<string, { latestContributorPrice: number | null; latestContributorAt?: number | null }>;

/**
 * What a search shows on the map: the pins it answers with (the rest dim) and,
 * for a drink or price question, the cheapest pubs with their dated figures.
 */
export function useMapSearchView({ cityId, query, matches, queryVenues, lensPrices, favoriteBeer, signals, zoneIndex }: {
  cityId: CityId;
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
  const beer = lensPrices ? null : view.beer;
  const beerId = beer?.id ?? favoriteBeer?.id ?? null;
  const listed = useSearchedBeerPrices(cityId === "london" ? (beer?.id ?? null) : null);
  const { matches: answered, matchIds, priceRows } = useMemo(
    () => {
      if (listed === "loading") return mapSearchAnswer(matches, mode, () => null);
      const pinned = laneEvidenceFor(lensPrices, signals, zoneIndex, beerId);
      return mapSearchAnswer(matches, mode, (venue) => {
        const priceGbp = listed?.get(venue.id);
        return priceGbp === undefined ? pinned(venue) : { priceGbp, source: "listed price" };
      });
    },
    [matches, mode, lensPrices, signals, zoneIndex, beerId, listed],
  );
  const frameVenues = useMemo(() => (matchIds ? queryVenues.filter((venue) => matchIds.has(venue.id)) : queryVenues), [matchIds, queryVenues]);
  return { view, beer, matches: answered, matchIds, priceRows: listed === "loading" ? NO_ROWS : priceRows, pricesLoading: listed === "loading", frameVenues };
}
