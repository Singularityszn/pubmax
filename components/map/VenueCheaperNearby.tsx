"use client";

import { useId, useMemo } from "react";

import { listedPourDrinkLabel } from "@/lib/landingNonBeerEligibility";
import PriceBadge from "@/components/PriceBadge";
import { cheaperNearbyFor, laneEvidenceFor } from "@/lib/cheaperNearby";
import type { MapLensPrice } from "@/lib/mapExperienceLens";
import { priceBand, priceBandAreaForVenue } from "@/lib/priceBand";
import { formatPrice, type Venue } from "@/lib/venues";
import type { ZonePintIndex } from "@/lib/zones";

import "./venueCheaperNearby.css";

type Signals = ReadonlyMap<string, { latestContributorPrice: number | null }>;

/**
 * One line under the pub's price: the closest pub with a lower figure for the
 * map's drink, its price and real distance. Tapping it opens
 * that pub. Nothing renders when no figure nearby beats this one.
 */
export default function VenueCheaperNearby({
  venue,
  venues,
  lensPrices,
  signals,
  zoneIndex,
  onSelectVenue,
}: {
  venue: Venue;
  /** The pubs the map draws. Their figures are the ones the pins print. */
  venues: readonly Venue[];
  /** The drink lens's figures, or null on the pint lane. */
  lensPrices: ReadonlyMap<string, MapLensPrice> | null;
  /** The merged drop and community signal the pins paint. */
  signals: Signals;
  zoneIndex: ZonePintIndex | null;
  onSelectVenue: (id: string) => void;
}) {
  const evidenceFor = useMemo(() => laneEvidenceFor(lensPrices, signals, zoneIndex), [lensPrices, signals, zoneIndex]);
  const answer = useMemo(() => cheaperNearbyFor(venue, venues, evidenceFor), [venue, venues, evidenceFor]);
  const detailId = useId();
  if (!answer) return null;
  const { evidence } = answer;
  const drink = evidence.drinkLabel ? listedPourDrinkLabel({ drink: evidence.drinkLabel, servingSize: evidence.servingSize ?? null }) : null;
  // The line opens another pub. Its name says where it goes, so the sheet keeps one price action.
  return (
    <button
      type="button"
      className="venueCheaperNearby"
      data-venue-cheaper-nearby=""
      aria-label={`${answer.label}: open ${answer.name}, ${formatPrice(evidence.priceGbp)}${drink ? `, ${drink}` : ""}`}
      aria-describedby={detailId}
      onClick={() => onSelectVenue(answer.venueId)}
    >
      <span className="venueCheaperNearbyLead">
        {answer.label} · <strong>{answer.name}</strong>
      </span>
      <PriceBadge band={lensPrices ? null : priceBand(evidence.priceGbp, priceBandAreaForVenue(answer.venueId))}>
        {formatPrice(evidence.priceGbp)}
      </PriceBadge>
      <small id={detailId}>
        {drink ? `${drink} · ` : ""}{answer.km < 0.05 ? "Less than 0.1" : answer.km.toFixed(1)} km away
      </small>
    </button>
  );
}
