import { useEffect, useState } from "react";

import { DEFAULT_CITY_ID, type CityId } from "@/lib/cities";
import type { MapSearchView } from "@/lib/mapSearchView";
import type { Venue } from "@/lib/venues";
import { loadNearbyPricedVenues, type SlimVenue } from "@/lib/venuesSlim";

/** Past this the loaded pubs answer, and the rest join when they land. */
const WAIT_MS = 2000;

// "cheapest" and "under" come before the drink or the figure, so the read
// starts while the reader still types.
const PRICE_QUESTION_START = /^(?:cheap|under|below)/;

export type WholeCityPrices = {
  /** The map's own first pubs have landed, so these never stand in for them. */
  ready: boolean;
  /** Every pub the map holds. A held pub keeps its own row. */
  held: readonly Venue[];
  add: (rows: SlimVenue[]) => void;
};

/**
 * The map holds only the pubs around the places it has shown, so its cheapest
 * Guinness is the cheapest one nearby. A beer or price question adds every
 * priced London pub. True while an answer should wait for them.
 */
export function useWholeCityPrices(cityId: CityId, view: MapSearchView, { ready, held, add }: WholeCityPrices): boolean {
  const inLondon = ready && cityId === DEFAULT_CITY_ID;
  // The area can be outside the loaded tiles even before a beer is chosen.
  const asks = inLondon && (view.style ? view.area !== null :
    view.beer !== null || view.anyPint || (view.priceLimit !== null && !view.nameText));
  const wants = asks || (inLondon && !view.style && PRICE_QUESTION_START.test(view.text));
  const [rows, setRows] = useState<SlimVenue[] | null>(null);
  const [waived, setWaived] = useState(false);

  // A failed read is not kept, so the next question asks again.
  useEffect(() => {
    if (!wants || rows) return;
    let live = true;
    void loadNearbyPricedVenues(cityId).catch(() => null).then((pack) => {
      if (!live) return;
      if (pack?.status === "ready" && pack.rows.length > 0) setRows(pack.rows);
      else setWaived(true);
    });
    return () => { live = false; };
  }, [cityId, rows, wants]);

  const waiting = asks && !rows && !waived;
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setTimeout(() => setWaived(true), WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [waiting]);

  // Runs again when a map retry has dropped its pins.
  useEffect(() => {
    if (!asks || !rows) return;
    const ids = new Set(held.map((venue) => venue.id));
    const missing = rows.filter((row) => !ids.has(row.id));
    if (missing.length > 0) add(missing);
  }, [add, asks, held, rows]);

  return waiting;
}
