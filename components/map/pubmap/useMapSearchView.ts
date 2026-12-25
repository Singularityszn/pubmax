import { useMemo } from "react";

import type { Beer } from "@/lib/beers";
import { laneEvidenceFor } from "@/lib/cheaperNearby";
import type { NamedBeerLens } from "@/components/map/pubmap/useNamedBeerLens";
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
export function useMapSearchView({ cityId, query, matches, queryVenues, lensPrices, namedBeer, favoriteBeer, signals, zoneIndex, wholeCity }: {
  cityId: CityId;
  query: string;
  /** The pubs the query's name text and the other filters keep. */
  matches: Venue[];
  /** The drawn pins among those matches, which the camera frames. */
  queryVenues: Venue[];
  lensPrices: ReadonlyMap<string, MapLensPrice> | null;
  namedBeer: NamedBeerLens | null;
  /** The favourite pint the pins print, if one is selected. */
  favoriteBeer: Beer | undefined;
  signals: Signals;
  zoneIndex: ZonePintIndex | null;
  wholeCity: WholeCityPrices;
}) {
  const view = useMemo(() => readMapSearchView(query), [query]);
  // Read the same prices as the pins and the budget, including when the
  // selected drink was temporarily replaced by a search.
  const searchedBrand = namedBeer && view.beer?.id === namedBeer.id ? view.beer : null;
  const anotherDrinkOwnsPrices = lensPrices !== null && !searchedBrand;
  const mode = searchAnswerMode(anotherDrinkOwnsPrices ? { ...view, beer: null } : view);
  const pricedBeer = anotherDrinkOwnsPrices ? undefined : view.beer ?? favoriteBeer;
  const beerId = pricedBeer?.id ?? null;
  // "stout" is not the reader's favourite, so its list keeps the plain heading.
  const beerLabel = namedBeer?.label ?? (view.drink && !view.beer ? undefined : pricedBeer?.label);
  const readingCity = useWholeCityPrices(cityId, view, anotherDrinkOwnsPrices ? { ...wholeCity, ready: false } : wholeCity);
  const pricesLoading = (namedBeer?.status === "loading" && mode !== "name" && mode !== "none") || readingCity;
  const { matches: answered, matchIds, priceRows } = useMemo(
    () => {
      if (pricesLoading) return { ...mapSearchAnswer(matches, "none", () => null), priceRows: mode === "none" ? null : NO_ROWS };
      return mapSearchAnswer(matches, mode, laneEvidenceFor(lensPrices, signals, zoneIndex, beerId));
    },
    [matches, mode, lensPrices, signals, zoneIndex, beerId, pricesLoading],
  );
  // An empty frame makes a shared link wait for the prices before it moves the map.
  const frameVenues = useMemo(() => (pricesLoading ? [] : matchIds ? queryVenues.filter((venue) => matchIds.has(venue.id)) : queryVenues), [matchIds, pricesLoading, queryVenues]);
  return { view, searchedBrand, pricedBeer, beerLabel, matches: answered, matchIds, priceRows: priceRows ?? (searchedBrand || view.anyPint ? NO_ROWS : null), pricesLoading, frameVenues };
}
