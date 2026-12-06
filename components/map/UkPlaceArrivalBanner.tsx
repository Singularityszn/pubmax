"use client";

import { MapPin, X } from "lucide-react";
import { useEffect, useState } from "react";

import { createUkBaseLoader, type UkBasePub } from "@/lib/ukBasePubs";
import type { Venue } from "@/lib/venues";
import type { DropWithPhotos } from "@/components/map/usePintDrops";
import type { CommunityPrice } from "@/lib/communityPrice";
import type { VenuePriceReadStatus } from "@/lib/mapExperienceLens";
import { haversineKm } from "@/lib/haversine";
import { UK_PLACE_PRICE_RADIUS_KM, ukPlaceArrivalHasNoPrices, type UkPlaceMapArrival } from "@/lib/ukPlaceSearch";

import "./ukPlaceArrivalBanner.css";

export default function UkPlaceArrivalBanner({
  arrival,
  drops,
  prices,
  priceReads,
  venues,
  dropsComplete,
}: {
  arrival: UkPlaceMapArrival;
  drops: ReadonlyMap<string, DropWithPhotos[]>;
  prices: ReadonlyMap<string, CommunityPrice[]>;
  priceReads: ReadonlyMap<string, VenuePriceReadStatus>;
  venues: readonly Venue[];
  dropsComplete: boolean;
}) {
  const [dismissed, setDismissed] = useState(false);
  const [evidence, setEvidence] = useState<{ key: string; pubs: UkBasePub[] } | null>(null);
  const key = `${arrival.lat},${arrival.lng}`;
  useEffect(() => {
    let cancelled = false;
    const latDelta = UK_PLACE_PRICE_RADIUS_KM / 111;
    const lngDelta = latDelta / Math.cos(arrival.lat * Math.PI / 180);
    void createUkBaseLoader().pubsForBounds({
      west: arrival.lng - lngDelta, east: arrival.lng + lngDelta,
      south: arrival.lat - latDelta, north: arrival.lat + latDelta,
    }).then((read) => {
      if (!cancelled && read.status === "ready") setEvidence({ key, pubs: read.pubs });
    });
    return () => { cancelled = true; };
  }, [arrival.lat, arrival.lng, key]);
  const pricedIds = new Set<string>();
  for (const [id, rows] of drops) if (rows.some((row) => row.priceGbp != null)) pricedIds.add(id);
  for (const [id, rows] of prices) if (rows.length > 0) pricedIds.add(id);
  const nearbyPricedVenue = venues.some((venue) => pricedIds.has(venue.id) &&
    haversineKm([arrival.lng, arrival.lat], [venue.longitude, venue.latitude]) <= UK_PLACE_PRICE_RADIUS_KM);
  if (dismissed) return null;

  return (
    <aside
      className="ukPlaceArrival"
      aria-label={`${arrival.name} map coverage`}
    >
      <MapPin className="ukPlaceArrivalIcon" size={16} aria-hidden="true" />
      <span className="ukPlaceArrivalCopy">
        <strong>{arrival.name} pubs are on the map.</strong>
        {dropsComplete && evidence?.key === key && !nearbyPricedVenue && ukPlaceArrivalHasNoPrices(arrival, evidence.pubs, pricedIds, priceReads) ? (
          <span>No prices logged here yet. Tap a pub and you could be first.</span>
        ) : null}
      </span>
      <button
        type="button"
        className="ukPlaceArrivalDismiss"
        onClick={() => setDismissed(true)}
        aria-label={`Dismiss ${arrival.name} map note`}
      >
        <X size={20} aria-hidden="true" />
      </button>
    </aside>
  );
}
