"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";

import { cheapestPintPoints } from "@/lib/cheapestPintScope";
import { basePubPint } from "@/lib/loggedPints";
import type { CityId } from "@/lib/cities";
import { isNationalBaseVenueId, venueIdMatchesCity } from "@/lib/cityVenueIds";
import type { MapDrinkPick } from "@/lib/drinkLanes";
import { livePintsToday } from "@/lib/goldenPint";
import { venueToPricedPoint, WIDENED_RADIUS_KM } from "@/lib/nearMeAnswer";
import { setMapPriceBandChoice } from "@/lib/mapPriceBandFilter";
import { nearMeFiltersNarrow, nearMeLoadedOnly, nearMeMatchingPubs, pintsUnderFilters, pointForNamedBeer, type NearMeFilters, type NearMeSignals } from "@/lib/nearMeFilteredPints";
import { nearDrinkForBeer, nearDrinkForMapPick } from "@/lib/nearDrinks";
import { nearestPubPrice, unloadedPubPrice, type NearestPubPriceView } from "@/lib/nearestPubPrice";
import { NO_PINT_PRICE_CAP } from "@/lib/pintPriceCapValue";
import type { UkBaseRestore } from "@/lib/pubMap";
import { subscribeTwentyBuys, twentyBuysOn } from "@/lib/twentyBuys";
import { isUkBaseId, type UkBasePub } from "@/lib/ukBasePubs";
import { readCheapestPintPack } from "@/lib/useCheapestPintPack";
import { useLondonDay } from "@/lib/useLondonDay";
import type { Venue } from "@/lib/venues";
import type { ZonePintIndex } from "@/lib/zones";

import NearMeNow from "./NearMeNow";
import type { NearMeHostLocate } from "./useNearMeLocate";
import { useUncoveredPubs, basePubPoint, recentBasePints } from "./useUncoveredPubs";

/** The base pubs that no other list names. A pub the map holds keeps its own row. */
function unheldPubs(pubs: readonly UkBasePub[], holds: (id: string) => boolean): UkBasePub[] {
  return pubs.filter((pub) => !holds(pub.id) && !(pub.curatedVenueId && holds(pub.curatedVenueId)));
}

/** Outside our cities the map can hold prices further out, pubs with no listed price, or no pub at all. */
function uncoveredEmptyLine(pubs: readonly UkBasePub[]): string {
  if (pubs.length === 0) return "We have no pubs near you on the map yet";
  return pubs.some(basePubPint)
    ? `No recent pint prices within ${WIDENED_RADIUS_KM} km of you`
    : "We have pubs near you, but none lists a pint price yet";
}

/**
 * The map's Near me sheet. Its price list ranks the city's pack, the list the
 * map's cheapest pint scope reads, under the same pints drinkers confirmed today
 * (lib/cheapestPintScope.ts), so the sheet and the card name the same cheapest
 * pint at the same figure for one location. The map's own pubs still answer
 * every other line of the sheet. Both follow the filters the Near me button counts.
 */
export default function MapNearMe({
  cityId,
  filters,
  livePubs,
  signals,
  zoneIndex,
  lensPrices,
  favoriteBeer,
  spoonsValue,
  near,
  locating,
  onLocate,
  pubsLoadedWithin,
  onListed,
  onClearFilters,
  onSelectVenue,
  onRestoreBasePub,
  drinkPick,
}: {
  cityId: CityId;
  filters: NearMeFilters;
  /** The pubs and signals used to select today's confirmed pint in this scope. */
  livePubs: readonly Venue[];
  signals: NearMeSignals;
  /** The published zone medians the pins take their area estimates from. */
  zoneIndex: ZonePintIndex | null;
  lensPrices: NearestPubPriceView["lensPrices"];
  favoriteBeer: NearestPubPriceView["favoriteBeer"];
  /** The Spoons value view: its pins count units. */
  spoonsValue: boolean;
  near: { lat: number; lng: number } | null;
  /** The map's Near me request: "Update location" runs it, so the sheet and the map answer for one place. */
  locating: NearMeHostLocate["locating"];
  onLocate: NearMeHostLocate["locate"];
  pubsLoadedWithin: (lat: number, lng: number, km: number) => boolean;
  /** Told which pubs the price list names, so that the map draws them all. */
  onListed: (ids: readonly string[]) => void;
  onClearFilters: () => void;
  onSelectVenue: (id: string) => void;
  /** A national base pub has no record until the map restores it from its point. */
  onRestoreBasePub: (restore: UkBaseRestore) => void;
  drinkPick: MapDrinkPick;
}) {
  // One array per filter change lets the sheet answer again when the filters change and not on every map render.
  const matching = useMemo(() => nearMeMatchingPubs(filters, signals), [filters, signals]);
  const { uncovered, pubs: around, read: readAround } = useUncoveredPubs(near, cityId, signals);
  const points = useMemo(() => [
    ...matching.map((venue) => pointForNamedBeer(venueToPricedPoint(venue), filters.namedBeer)),
    ...pintsUnderFilters(unheldPubs(around, (id) => filters.loaded.has(id)).map(basePubPoint), matching, filters),
  ], [around, filters, matching]);
  const day = useLondonDay();
  // A string, so the sheet answers again only when a confirmed pint changes.
  const live = useMemo(() => (day ? JSON.stringify(livePintsToday(livePubs, signals, day)) : null), [day, livePubs, signals]);
  // The city's list holds each pub's cheapest pint. Only the pubs on the map carry one beer's own price.
  const beerPoints = filters.namedBeer ? points : null;
  const loadPints = useCallback(
    async () => {
      if (beerPoints) return beerPoints;
      const local = await readAround();
      if (!local) return null;
      // Outside the city packs, a local answer must not need a download of London prices.
      if (local.uncovered) {
        return pintsUnderFilters(recentBasePints(local.pubs, day), matching, filters);
      }
      const pack = await readCheapestPintPack(cityId, "all");
      if (!pack) return null;
      const ranked = cheapestPintPoints(pack, day, live ? JSON.parse(live) : null);
      return pintsUnderFilters(ranked, matching, filters);
    },
    [beerPoints, cityId, day, filters, live, matching, readAround],
  );
  const select = useCallback(
    (id: string) => {
      if (isUkBaseId(id)) {
        const pub = around.find((entry) => entry.id === id);
        if (pub) onRestoreBasePub({ id, hint: { lat: pub.lat, lng: pub.lng } });
        else void readCheapestPintPack(cityId, "all").then((pack) => {
          const at = pack?.rows.find((row) => row.id === id)?.at;
          onRestoreBasePub({ id, hint: at ? { lat: at[0], lng: at[1] } : null });
        });
      }
      onSelectVenue(id);
    },
    [around, cityId, onRestoreBasePub, onSelectVenue],
  );
  const openDrinkPub = useCallback(({ id, lat, lng }: { id: string; lat: number; lng: number }) => {
    if (isNationalBaseVenueId(id)) onRestoreBasePub({ id, hint: { lat, lng } });
    // A pub of another city is not on this map, so its link opens that city.
    else if (!venueIdMatchesCity(id, cityId)) return false;
    onSelectVenue(id);
    return true;
  }, [cityId, onRestoreBasePub, onSelectVenue]);
  const mapDrink = filters.experienceLens === "no-alcohol" ? "alcohol-free"
    : drinkPick !== "beer" ? nearDrinkForMapPick(drinkPick)
      : favoriteBeer ? nearDrinkForBeer(favoriteBeer.id) : null;
  const twentyBuys = useSyncExternalStore(subscribeTwentyBuys, twentyBuysOn, () => false);
  const priceForNearest = (id: string, listedGbp?: number) => {
    const counting = twentyBuys || spoonsValue;
    const venue = filters.loaded.get(id);
    if (venue) return nearestPubPrice(venue, signals, { lensPrices, favoriteBeer, counting, zoneIndex, maxPrice: filters.maxPrice ?? NO_PINT_PRICE_CAP });
    if (counting || lensPrices || favoriteBeer) return null;
    return unloadedPubPrice(id, listedGbp, around.find((pub) => pub.id === id));
  };
  const clear = () => {
    setMapPriceBandChoice("all");
    onClearFilters();
  };
  return (
    <NearMeNow
      cityId={cityId}
      onSelectVenue={select}
      titledByHost
      drinkSearch={{ drink: mapDrink, onOpenPub: openDrinkPub }}
      initialLocation={near}
      hostLocate={{ locating, locate: onLocate }}
      pubsLoadedWithin={pubsLoadedWithin}
      venues={points}
      loadPints={loadPints}
      filter={nearMeFiltersNarrow(filters)
        ? { loadedOnly: nearMeLoadedOnly(filters), read: filters.read, onClear: clear }
        : null}
      priceForNearest={priceForNearest}
      onListed={onListed}
      emptyLine={uncovered ? uncoveredEmptyLine(around) : undefined}
    />
  );
}
