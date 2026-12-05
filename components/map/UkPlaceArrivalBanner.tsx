"use client";

import { MapPin, X } from "lucide-react";
import { useState } from "react";

import type { UkBasePub } from "@/lib/ukBasePubs";
import { ukPlaceArrivalHasNoPrices, type UkPlaceMapArrival } from "@/lib/ukPlaceSearch";

import "./ukPlaceArrivalBanner.css";

export default function UkPlaceArrivalBanner({
  arrival,
  pubs,
}: {
  arrival: UkPlaceMapArrival;
  /** The base pubs the map has loaded. */
  pubs: readonly UkBasePub[];
}) {
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) return null;

  return (
    <aside
      className="ukPlaceArrival"
      aria-label={`${arrival.name} map coverage`}
    >
      <MapPin className="ukPlaceArrivalIcon" size={16} aria-hidden="true" />
      <span className="ukPlaceArrivalCopy">
        <strong>{arrival.name} pubs are on the map.</strong>
        {ukPlaceArrivalHasNoPrices(arrival, pubs) ? (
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
