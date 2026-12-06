"use client";

import { useEffect, useState } from "react";
import { Star } from "lucide-react";
import type * as maplibregl from "maplibre-gl";

import {
  cheapestPintAnswer,
  cheapestPintEmptyLine,
  cheapestPintLead,
  type CheapestPintPack,
  type CheapestPintPackScope,
} from "@/lib/cheapestPintScope";
import type { CityId } from "@/lib/cities";
import type { DrinkCategory } from "@/lib/drinks";
import { priceBand, priceBandAreaForVenue, priceBandClass } from "@/lib/priceBand";
import { readCheapestPintPack } from "@/lib/readCheapestPintPack";
import { useLondonDay } from "@/lib/useLondonDay";
import { formatPrice, type Venue } from "@/lib/venues";

import PintRoulette from "@/components/map/pintRoulette/PintRoulette";

import GoldenPintRing from "./GoldenPintRing";

import "./mapBestPintCard.css";

/**
 * The city's pack. A reader who shared a location needs every row, and the
 * rest need only the city's own answer. The pack held stays up while a wider
 * one loads, so the card does not blink when a location arrives.
 */
function useCheapestPintPack(cityId: CityId, scope: CheapestPintPackScope | null): CheapestPintPack | null {
  const [pack, setPack] = useState<CheapestPintPack | null>(null);
  useEffect(() => {
    if (!scope) return;
    let cancelled = false;
    void readCheapestPintPack(cityId, scope).then((next) => {
      if (!cancelled && next) setPack(next);
    });
    return () => {
      cancelled = true;
    };
  }, [cityId, scope]);
  return pack?.cityId === cityId ? pack : null;
}

/**
 * The resting phone map's bottom card: the cheapest pint near the reader once
 * they have shared a location, or else the cheapest pint in the city
 * (lib/cheapestPintScope.ts). It never asks for a location. Today's Golden
 * Pint takes the card when a price in that scope is dated today. It shows no
 * source. A tap opens the pub, in a part of the map that is loaded or not.
 */
export default function MapBestPintCard({
  map,
  venues,
  cityId,
  near,
  drink,
  onOpen,
}: {
  map: maplibregl.Map | null;
  venues: readonly Venue[];
  cityId: CityId;
  /** The reader's location, only when they have already shared it. */
  near: { lat: number; lng: number } | null;
  drink: DrinkCategory;
  onOpen: (venueId: string) => void;
}) {
  // The crown is today's, so a new London day picks again with no other change.
  const day = useLondonDay();
  // The pack holds pints. Another drink has no whole-city list, so it has no card.
  const pack = useCheapestPintPack(cityId, drink !== "beer" ? null : near ? "all" : "top");
  if (!pack || !day || drink !== "beer") return null;
  const answer = cheapestPintAnswer(pack, near, day);
  if (!answer) {
    const emptyLine = cheapestPintEmptyLine(pack);
    return emptyLine ? <p className="explorePinCard mapBestPintEmpty">{emptyLine}</p> : null;
  }
  const { row, golden } = answer;
  const price = formatPrice(row.priceGbp);
  const band = priceBandClass(priceBand(row.priceGbp, priceBandAreaForVenue(row.id)));
  const lead = cheapestPintLead(answer, pack.cityName);
  const open = () => {
    // A pub the map opens from its own point is opened by the hunt's link.
    if (row.href) window.location.assign(row.href);
    else onOpen(row.id);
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
