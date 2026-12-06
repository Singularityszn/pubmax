"use client";

import { useMemo } from "react";
import { Star } from "lucide-react";
import type * as maplibregl from "maplibre-gl";

import { drinkLaneNoun } from "@/lib/drinkLanes";
import type { DrinkCategory } from "@/lib/drinks";
import { mapBestPint, type GoldenPintSignals } from "@/lib/goldenPint";
import type { MapLensPrice } from "@/lib/mapExperienceLens";
import { priceBand, priceBandAreaForVenue, priceBandClass } from "@/lib/priceBand";
import { useLondonDay } from "@/lib/useLondonDay";
import { formatPrice, type Venue } from "@/lib/venues";
import type { ZonePintIndex } from "@/lib/zones";

import PintRoulette from "@/components/map/pintRoulette/PintRoulette";

import GoldenPintRing from "./GoldenPintRing";

import "./mapBestPintCard.css";

/**
 * The resting phone map's bottom card: today's Golden Pint, or the cheapest
 * figure on the map when nothing is priced today. It shows the figure the pin
 * prints and never a source. A tap flies to the pub and opens its sheet.
 */
export default function MapBestPintCard({
  map,
  venues,
  lensPrices,
  signals,
  zoneIndex,
  drink,
  onOpen,
}: {
  map: maplibregl.Map | null;
  venues: readonly Venue[];
  lensPrices: ReadonlyMap<string, MapLensPrice> | null;
  signals: GoldenPintSignals;
  zoneIndex: ZonePintIndex | null;
  drink: DrinkCategory;
  onOpen: (venueId: string) => void;
}) {
  // The crown is today's, so a new London day picks again with no other change.
  const day = useLondonDay();
  const best = useMemo(
    () => (day ? mapBestPint(venues, { lensPrices, signals, zoneIndex, favoriteBeerId: null }) : null),
    [day, venues, lensPrices, signals, zoneIndex],
  );
  const goldenVenueId = best?.golden ? best.venueId : null;
  if (!best) return null;
  const noun = drink === "beer" ? "pint" : drinkLaneNoun(drink);
  const price = formatPrice(best.priceGbp);
  // The figure wears its pint band (lib/priceBand.ts). Another drink has none.
  const band = drink === "beer" ? priceBandClass(priceBand(best.priceGbp, priceBandAreaForVenue(best.venueId))) : "";
  const lead = best.golden ? `Golden Pint · cheapest ${noun} priced today` : `Cheapest ${noun} on the map`;
  return (
    <>
      {map ? <GoldenPintRing map={map} venueId={goldenVenueId} /> : null}
      {map && drink === "beer" ? <PintRoulette map={map} venues={venues} onOpen={onOpen} /> : null}
      <div className="explorePinCard mapBestPintCard" data-golden={best.golden ? "" : undefined}>
        <button
          type="button"
          className="explorePinOpen mapBestPintOpen"
          aria-label={`${best.golden ? "Today's " : ""}${lead}: ${best.name}, ${price}. Show it on the map`}
          onClick={() => onOpen(best.venueId)}
        >
          <small className="mapBestPintLead">
            {best.golden ? <Star size={13} aria-hidden="true" /> : null}
            {lead}
          </small>
          <span className="mapBestPintWhere">
            {best.name}{best.area ? ` · ${best.area}` : ""}
          </span>
          <span className={`explorePinPrice ${band}`}>{price}</span>
        </button>
      </div>
    </>
  );
}
