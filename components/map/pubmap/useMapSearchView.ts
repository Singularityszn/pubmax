import { useMemo } from "react";

import type { Beer } from "@/lib/beers";
import { laneEvidenceFor } from "@/lib/cheaperNearby";
import { useSearchedBeerPrices } from "@/components/map/pubmap/useSearchedBeerPrices";
import { useWholeCityPrices, type WholeCityPrices } from "@/components/map/pubmap/useWholeCityPrices";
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
export function useMapSearchView({ cityId, query, matches, queryVenues, lensPrices, favoriteBeer, signals, zoneIndex, wholeCity }: {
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
  wholeCity: WholeCityPrices;
}) {
  const view = useMemo(() => readMapSearchView(query), [query]);
  const searchedBeer = lensPrices ? null : view.beer;
  // In a drink lens the rows and pins are that lens's own, whatever beer is typed.
  const mode = searchAnswerMode(lensPrices ? { ...view, beer: null } : view);
  const pricedBeer = searchedBeer ?? favoriteBeer;
  const beerId = pricedBeer?.id ?? null;
  // "stout" is not the reader's favourite, so its list keeps the plain heading.
  const beerLabel = view.drink && !searchedBeer ? undefined : pricedBeer?.label;
  const listed = useSearchedBeerPrices(cityId === "london" ? (searchedBeer?.id ?? null) : null);
  const readingCity = useWholeCityPrices(cityId, view, lensPrices ? { ...wholeCity, ready: false } : wholeCity);
  const pricesLoading = listed.status === "loading" || readingCity;
  const { matches: answered, matchIds, priceRows } = useMemo(
    () => {
      if (pricesLoading) return { ...mapSearchAnswer(matches, "none", () => null), priceRows: NO_ROWS };
      if (listed.status !== "ready") return mapSearchAnswer(matches, mode, laneEvidenceFor(lensPrices, signals, zoneIndex, beerId));
      return mapSearchAnswer(matches, mode, (venue) => {
        const priceGbp = listed.prices.get(venue.id);
        return priceGbp === undefined ? null : { priceGbp, source: "listed price" };
      });
    },
    [matches, mode, lensPrices, signals, zoneIndex, beerId, listed, pricesLoading],
  );
  // An empty frame makes a shared link wait for the prices before it moves the map.
  const frameVenues = useMemo(() => (pricesLoading ? [] : matchIds ? queryVenues.filter((venue) => matchIds.has(venue.id)) : queryVenues), [matchIds, pricesLoading, queryVenues]);
  return { view, pricedBeer, beerLabel, matches: answered, matchIds, priceRows, pricesLoading, frameVenues };
}
