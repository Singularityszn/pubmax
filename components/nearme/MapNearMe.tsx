"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";

import { cheapestPintPoints } from "@/lib/cheapestPintScope";
import type { CityId } from "@/lib/cities";
import { livePintsToday } from "@/lib/goldenPint";
import { venueToPricedPoint } from "@/lib/nearMeAnswer";
import { setMapPriceBandChoice } from "@/lib/mapPriceBandFilter";
import { nearMeFiltersNarrow, nearMeLoadedOnly, nearMeMatchingPubs, pintsUnderFilters, type NearMeFilters, type NearMeSignals } from "@/lib/nearMeFilteredPints";
import { nearestPubPrice, type NearestPubPriceView } from "@/lib/nearestPubPrice";
import type { UkBaseRestore } from "@/lib/pubMap";
import { subscribeTwentyBuys, twentyBuysOn } from "@/lib/twentyBuys";
import { isUkBaseId } from "@/lib/ukBasePubs";
import { readCheapestPintPack } from "@/lib/useCheapestPintPack";
import { useLondonDay } from "@/lib/useLondonDay";
import type { Venue } from "@/lib/venues";
import type { ZonePintIndex } from "@/lib/zones";

import NearMeNow from "./NearMeNow";
import type { NearMeHostLocate } from "./useNearMeLocate";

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
}) {
  // One array per filter change lets the sheet answer again when the filters change and not on every map render.
  const matching = useMemo(() => nearMeMatchingPubs(filters, signals), [filters, signals]);
  const points = useMemo(() => matching.map(venueToPricedPoint), [matching]);
  const day = useLondonDay();
  // A string, so the sheet answers again only when a confirmed pint changes.
  const live = useMemo(() => (day ? JSON.stringify(livePintsToday(livePubs, signals, day)) : null), [day, livePubs, signals]);
  const loadPints = useCallback(
    () => readCheapestPintPack(cityId, "all").then((pack) => (pack
      ? pintsUnderFilters(cheapestPintPoints(pack, day, live ? JSON.parse(live) : null), matching, filters)
      : null)),
    [cityId, day, filters, live, matching],
  );
  const select = useCallback(
    (id: string) => {
      if (isUkBaseId(id)) {
        void readCheapestPintPack(cityId, "all").then((pack) => {
          const at = pack?.rows.find((row) => row.id === id)?.at;
          onRestoreBasePub({ id, hint: at ? { lat: at[0], lng: at[1] } : null });
        });
      }
      onSelectVenue(id);
    },
    [cityId, onRestoreBasePub, onSelectVenue],
  );
  const twentyBuys = useSyncExternalStore(subscribeTwentyBuys, twentyBuysOn, () => false);
  const priceForNearest = (id: string) => {
    const venue = filters.loaded.get(id);
    return venue ? nearestPubPrice(venue, signals, { lensPrices, favoriteBeer, counting: twentyBuys || spoonsValue, zoneIndex, maxPrice: filters.maxPrice }) : null;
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
    />
  );
}
