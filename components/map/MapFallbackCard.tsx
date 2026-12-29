"use client";

import Link from "next/link";
import { ICON_SIZE } from "@/lib/iconScale";
import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { MapRecoveryRows, useMapRecovery } from "@/components/map/MapRecovery";

import { comparableVenuePint } from "@/lib/comparableVenuePint";
import { mapVenueListPriceEvidence } from "@/lib/mapVenueListPrice";
import type { Venue } from "@/lib/venues";
import { venueAreaLabel } from "@/lib/venueDisplay";
import "./mapFallbackCard.css";

/**
 * The one thing the map shows when there is no map.
 *
 * This card was written inside `components/PubMapCanvas.tsx` for the five ways
 * a MOUNTED canvas can die. It lives here because the shell needs exactly the
 * same view for the two ways the canvas never mounts at all (its module never
 * arrived; it never answered inside the readiness ceiling), and the map may
 * have ONE venue view rather than a second one that drifts from it. Both
 * callers hand it a decided heading and sentence; it decides nothing.
 *
 * The rows are the slim pin index, which needs no WebGL: tapping one opens the
 * same venue sheet a pin tap opens. The fallback action order is documented
 * in README.md under Features, 3-D map.
 * The technical disclosure is a plain React toggle rather than a native
 * `<details>`, because the canvas's own RAF loop kept racing native
 * click-activation in CDP-driven clicks; this card keeps that shape so the two
 * callers behave identically.
 */
export default function MapFallbackCard({
  heading,
  message,
  detail,
  venues,
  onSelectVenue,
  onRetry,
  retryLabel = "Retry",
}: {
  heading: string;
  message: string;
  /** Raw browser diagnostic, shown only behind the disclosure. */
  detail?: string | null;
  /** Already ranked and capped by the caller (lib/mapFallbackVenues.ts). */
  venues: readonly Venue[];
  onSelectVenue: (venueId: string) => void;
  /** Null where a retry could not possibly help, which hides the control. */
  onRetry?: (() => void) | null;
  retryLabel?: string;
}) {
  const [detailOpen, setDetailOpen] = useState(false);
  const hasRecovery = useMapRecovery();

  return (
    <div className="mapFallback" role="alert">
      <strong>{heading}</strong>
      <p>{message}{hasRecovery ? null : venues.length ? " Pick a pub from the list below." : " Browse all pubs instead."}</p>
      <Link className="mapFallbackBrowse" href="/pubs">
        Browse all pubs
      </Link>
      {onRetry ? (
        <button type="button" className="mapFallbackRetry" onClick={onRetry}>
          {retryLabel}
        </button>
      ) : null}
      {detail ? (
        <div className="mapFallbackDisclosure">
          <button
            type="button"
            className="mapFallbackDisclosureToggle"
            aria-expanded={detailOpen}
            onClick={() => setDetailOpen((open) => !open)}
          >
            Technical details
            <ChevronDown className="mapFallbackDisclosureChevron" size={ICON_SIZE.inline} aria-hidden="true" />
          </button>
          {detailOpen ? <small className="mapFallbackDetail">{detail}</small> : null}
        </div>
      ) : null}
      {hasRecovery ? <MapRecoveryRows /> : venues.length > 0 ? (
        <ul className="mapFallbackVenues" aria-label="Pubs you can still browse">
          {venues.map((venue) => {
            const price = comparableVenuePint(venue, null, false);
            const evidence = mapVenueListPriceEvidence(venue, null, null, null);
            return (
            <li key={venue.id}>
              <button
                type="button"
                className="mapFallbackVenue"
                onClick={() => onSelectVenue(venue.id)}
              >
                <span className="mapFallbackVenueName">{venue.name}</span>
                <span className="mapFallbackVenueMeta">
                  {venueAreaLabel(venue)}
                  {price != null && evidence?.priceGbp === price
                    ? ` · ${evidence.priceLabel}`
                    : ""}
                </span>
              </button>
            </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
