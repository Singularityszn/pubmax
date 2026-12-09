"use client";

import { useCallback, useMemo } from "react";

import { cheapestPintPoints } from "@/lib/cheapestPintScope";
import type { CityId } from "@/lib/cities";
import { livePintsToday, type GoldenPintSignals } from "@/lib/goldenPint";
import { venueToPricedPoint } from "@/lib/nearMeAnswer";
import type { UkBaseRestore } from "@/lib/pubMap";
import { isUkBaseId } from "@/lib/ukBasePubs";
import { readCheapestPintPack } from "@/lib/useCheapestPintPack";
import { useLondonDay } from "@/lib/useLondonDay";
import type { Venue } from "@/lib/venues";

import NearMeNow from "./NearMeNow";

/**
 * The map's Near me sheet. Its price list ranks the city's pack, the list the
 * map's cheapest pint scope reads, under the same pints drinkers confirmed today
 * (lib/cheapestPintScope.ts), so the sheet and the card name the same cheapest
 * pint at the same figure for one location. The map's own pubs still answer
 * every other line of the sheet.
 */
export default function MapNearMe({
  cityId,
  venues,
  livePubs,
  signals,
  near,
  onSelectVenue,
  onRestoreBasePub,
}: {
  cityId: CityId;
  /** The map's filtered pubs, including those without a price. */
  venues: readonly Venue[];
  /** The pubs and signals used to select today's confirmed pint in this scope. */
  livePubs: readonly Venue[];
  signals: GoldenPintSignals;
  near: { lat: number; lng: number } | null;
  onSelectVenue: (id: string) => void;
  /** A national base pub has no record until the map restores it from its point. */
  onRestoreBasePub: (restore: UkBaseRestore) => void;
}) {
  // One array per filter change lets the sheet answer again when the filters change and not on every map render.
  const points = useMemo(() => venues.map(venueToPricedPoint), [venues]);
  const day = useLondonDay();
  // A string, so the sheet answers again only when a confirmed pint changes.
  const live = useMemo(() => (day ? JSON.stringify(livePintsToday(livePubs, signals, day)) : null), [day, livePubs, signals]);
  const loadPints = useCallback(
    () => readCheapestPintPack(cityId, "all").then((pack) => (pack ? cheapestPintPoints(pack, day, live ? JSON.parse(live) : null) : null)),
    [cityId, day, live],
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
  return (
    <NearMeNow
      cityId={cityId}
      onSelectVenue={select}
      titledByHost
      initialLocation={near}
      venues={points}
      loadPints={loadPints}
    />
  );
}
