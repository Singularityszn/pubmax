"use client";

import { useMemo } from "react";
import { Star } from "lucide-react";
import type * as maplibregl from "maplibre-gl";

import {
  cheapestPintAnswer,
  cheapestPintEmptyLine,
  cheapestPintLead,
} from "@/lib/cheapestPintScope";
import type { CityId } from "@/lib/cities";
import type { DrinkCategory } from "@/lib/drinks";
import { livePintsToday, type GoldenPintSignals } from "@/lib/goldenPint";
import { priceBand, priceBandAreaForVenue, priceBandClass } from "@/lib/priceBand";
import type { UkBaseRestore } from "@/lib/pubMap";
import { isUkBaseId } from "@/lib/ukBasePubs";
import { useCheapestPintPack } from "@/lib/useCheapestPintPack";
import { useLondonDay } from "@/lib/useLondonDay";
import { formatPrice, type Venue } from "@/lib/venues";

import PintRoulette from "@/components/map/pintRoulette/PintRoulette";

import GoldenPintRing from "./GoldenPintRing";

import "./mapBestPintCard.css";

/**
 * The resting phone map's bottom card: the cheapest pint near the reader once
 * they have shared a location, or else the cheapest pint in the city
 * (lib/cheapestPintScope.ts). It never asks for a location. Today's Golden
 * Pint takes the card when a price in that scope is dated today, from the
 * city's pack or from a pint drinkers confirmed today. It shows no source. A
 * tap flies to the pub and opens its sheet in place, in a part of the map that
 * is loaded or not.
 */
export default function MapBestPintCard({
  map,
  venues,
  signals,
  cityId,
  near,
  drink,
  onOpen,
  onRestoreBasePub,
}: {
  map: maplibregl.Map | null;
  venues: readonly Venue[];
  signals: GoldenPintSignals;
  cityId: CityId;
  /** The reader's location, only when they have already shared it. */
  near: { lat: number; lng: number } | null;
  drink: DrinkCategory;
  onOpen: (venueId: string) => void;
  /** A national base pub has no record until the map restores it from its point. */
  onRestoreBasePub: (restore: UkBaseRestore) => void;
}) {
  // The crown is today's, so a new London day picks again with no other change.
  const day = useLondonDay();
  // The pack holds pints. Another drink has no whole-city list, so it has no card.
  const pack = useCheapestPintPack(cityId, drink !== "beer" ? null : near ? "all" : "top");
  const live = useMemo(() => (day ? livePintsToday(venues, signals, day) : null), [day, signals, venues]);
  if (!pack || !day || drink !== "beer") return null;
  const answer = cheapestPintAnswer(pack, near, day, live);
  if (!answer) {
    const emptyLine = cheapestPintEmptyLine(pack);
    return emptyLine ? <p className="explorePinCard mapBestPintEmpty">{emptyLine}</p> : null;
  }
  const { row, golden } = answer;
  const price = formatPrice(row.priceGbp);
  const band = priceBandClass(priceBand(row.priceGbp, priceBandAreaForVenue(row.id)));
  const lead = cheapestPintLead(answer, pack.cityName);
  const open = () => {
    if (isUkBaseId(row.id)) onRestoreBasePub({ id: row.id, hint: row.at ? { lat: row.at[0], lng: row.at[1] } : null });
    onOpen(row.id);
  };
  return (
    <>
      {map ? <GoldenPintRing map={map} venueId={golden ? row.id : null} /> : null}
      {map ? <PintRoulette map={map} venues={venues} onOpen={onOpen} /> : null}
      <div className="explorePinCard mapBestPintCard" data-golden={golden ? "" : undefined}>
        <button
          type="button"
          className="explorePinOpen mapBestPintOpen"
          aria-label={`${golden ? "Today's " : ""}${lead}: ${row.name}, ${price}. Show it on the map`}
          onClick={open}
        >
          <small className="mapBestPintLead">
            {golden ? <Star size={13} aria-hidden="true" /> : null}
            {lead}
          </small>
          <span className="mapBestPintWhere">
            {row.name}{row.area ? ` · ${row.area}` : ""}
          </span>
          <span className={`explorePinPrice ${band}`}>{price}</span>
        </button>
      </div>
    </>
  );
}
