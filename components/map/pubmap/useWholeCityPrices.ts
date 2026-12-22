import { useEffect, useRef, useState } from "react";

import { DEFAULT_CITY_ID, type CityId } from "@/lib/cities";
import type { MapSearchView } from "@/lib/mapSearchView";
import type { Venue } from "@/lib/venues";
import { loadNearbyPricedVenues, type SlimVenue } from "@/lib/venuesSlim";

export type WholeCityPrices = {
  /** The map's own first pubs have landed, so these never stand in for them. */
  ready: boolean;
  /** Every pub the map holds. A held pub keeps its own row. */
  held: readonly Venue[];
  add: (rows: SlimVenue[]) => void;
};

/**
 * The map holds only the pubs around the places it has shown, so its cheapest
 * Guinness is the cheapest one nearby. A pint price question adds every priced
 * London pub, once a visit. True while that read is on its way.
 */
export function useWholeCityPrices(cityId: CityId, view: MapSearchView, { ready, held, add }: WholeCityPrices): boolean {
  const asks = ready && cityId === DEFAULT_CITY_ID && view.drink !== "wine" && !view.nameText &&
    (view.drink !== null || view.underGbp !== null);
  const [settled, setSettled] = useState(false);
  const latest = useRef({ held, add });
  useEffect(() => { latest.current = { held, add }; }, [held, add]);
  useEffect(() => {
    if (!asks || settled) return;
    let live = true;
    void loadNearbyPricedVenues(cityId).catch(() => null).then((pack) => {
      if (!live) return;
      if (pack) {
        const ids = new Set(latest.current.held.map((venue) => venue.id));
        latest.current.add(pack.rows.filter((row) => !ids.has(row.id)));
      }
      setSettled(true);
    });
    return () => { live = false; };
  }, [asks, cityId, settled]);
  return asks && !settled;
}
