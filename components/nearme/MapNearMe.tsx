"use client";

import { useCallback, useMemo } from "react";

import { cheapestPintPoints } from "@/lib/cheapestPintScope";
import type { CityId } from "@/lib/cities";
import { venueToPricedPoint } from "@/lib/nearMeAnswer";
import type { UkBaseRestore } from "@/lib/pubMap";
import { isUkBaseId } from "@/lib/ukBasePubs";
import { readCheapestPintPack } from "@/lib/useCheapestPintPack";
import type { Venue } from "@/lib/venues";

import NearMeNow from "./NearMeNow";

/**
 * The map's Near me sheet. Its price list ranks the city's pack, the list the
 * map's bottom card reads (lib/cheapestPintScope.ts), so the sheet and the card
 * name the same cheapest pint for one location. The map's own pubs still
 * answer every other line of the sheet.
 */
export default function MapNearMe({
  cityId,
  venues,
  near,
  onSelectVenue,
  onRestoreBasePub,
}: {
  cityId: CityId;
  /** The map's filtered pubs, including those without a price. */
  venues: readonly Venue[];
  near: { lat: number; lng: number } | null;
  onSelectVenue: (id: string) => void;
  /** A national base pub has no record until the map restores it from its point. */
  onRestoreBasePub: (restore: UkBaseRestore) => void;
}) {
  // One array per filter change lets the sheet answer again when the filters change and not on every map render.
  const points = useMemo(() => venues.map(venueToPricedPoint), [venues]);
  const loadPints = useCallback(
    () => readCheapestPintPack(cityId, "all").then((pack) => (pack ? cheapestPintPoints(pack) : null)),
    [cityId],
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
