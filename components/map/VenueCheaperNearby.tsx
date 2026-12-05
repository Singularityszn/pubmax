"use client";

import { useCallback, useId, useMemo } from "react";

import PriceBadge from "@/components/PriceBadge";
import { cheaperNearbyFor, lensCheaperEvidence, pintCheaperEvidence } from "@/lib/cheaperNearby";
import type { MapLensPrice } from "@/lib/mapExperienceLens";
import { priceBand, priceBandAreaForVenue } from "@/lib/priceBand";
import { formatPrice, type Venue } from "@/lib/venues";
import type { ZonePintIndex } from "@/lib/zones";

import "./venueCheaperNearby.css";

type Signals = ReadonlyMap<string, { latestContributorPrice: number | null; latestContributorAt?: number | null }>;

/**
 * One line under the pub's price: the closest pub with a lower figure for the
 * map's drink, its price, source, date and real distance. Tapping it opens
 * that pub. Nothing renders when no dated figure nearby beats this one.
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
  const evidenceFor = useCallback(
    (pub: Venue) => (lensPrices ? lensCheaperEvidence(lensPrices.get(pub.id)) : pintCheaperEvidence(pub, signals, zoneIndex)),
    [lensPrices, signals, zoneIndex],
  );
  const answer = useMemo(() => cheaperNearbyFor(venue, venues, evidenceFor), [venue, venues, evidenceFor]);
  const detailId = useId();
  if (!answer) return null;
  const { evidence } = answer;
  // The line opens another pub. Its name says where it goes, so the sheet keeps one price action.
  return (
    <button
      type="button"
      className="venueCheaperNearby"
      data-venue-cheaper-nearby=""
      aria-label={`${answer.label}: open ${answer.name}, ${formatPrice(evidence.priceGbp)}`}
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
        {answer.km.toFixed(1)} km away · {evidence.source} · {evidence.dated}
      </small>
    </button>
  );
}
