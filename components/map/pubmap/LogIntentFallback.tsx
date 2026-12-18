import { markMapLocationExposure } from "@/lib/mapLocationExposure";
import "@/components/map/logIntentFallback.css";
import { X } from "lucide-react";
import { useState } from "react";

import SampleSkeleton from "@/components/ui/sample-skeleton";
import {
  formatLogNearbyDistance,
  LOG_NEARBY_PICKER_LIMIT,
  type LogNearbyCandidate,
  type LogNearbyOriginSource,
} from "@/lib/mapLogIntent";

// Log-drop fallback panel: shown when a ?log= arrival can't auto-pick a venue.
// Offers the nearby-pub list, a search action, and a "show all pubs" escape
// when filters hide everything.
// Extracted verbatim from PubMap (F1); the logIntentFallbackVisible guard
// stays in PubMap. Owns formatLogNearbyDistance.
//
// D1 — the list names its own origin. `origin` says what the order is measured
// from: the reader's GPS fix, or the centre of the map they are looking at.
// With neither, there is no list and the panel leads with search and the map.
export function LogIntentFallback({
  candidates,
  categoryPriceIntent = false,
  origin,
  locating = false,
  loading = false,
  filteredPubVenueCount,
  onPickVenue,
  onPrefetchVenue,
  onFocusSearch,
  onResetFilters,
  onLocation,
  onDismiss,
}: {
  candidates: LogNearbyCandidate[];
  categoryPriceIntent?: boolean;
  origin: LogNearbyOriginSource | null;
  locating?: boolean;
  loading?: boolean;
  filteredPubVenueCount: number;
  onPickVenue: (id: string) => void;
  onPrefetchVenue: (id: string) => void;
  onFocusSearch: () => void;
  onResetFilters: () => void;
  onLocation: (location: { lat: number; lng: number }) => void;
  /** D4 — the desktop panel's own way out. The phone sheet already has one. */
  onDismiss?: () => void;
}) {
  const [locationStatus, setLocationStatus] = useState<"idle" | "requesting" | "unavailable">("idle");
  const requestLocation = () => {
    if (!navigator.geolocation) {
      setLocationStatus("unavailable");
      return;
    }
    setLocationStatus("requesting");
    markMapLocationExposure();
    navigator.geolocation.getCurrentPosition(
      (position) => {
        onLocation({ lat: position.coords.latitude, lng: position.coords.longitude });
        setLocationStatus("idle");
      },
      () => setLocationStatus("unavailable"),
      { enableHighAccuracy: false, timeout: 5000, maximumAge: 60_000 },
    );
  };
  const listed = !locating && candidates.length > 0 && origin !== null;
  // The rows that will answer hold their space while the answer loads, so the
  // phone sheet does not grow under the reader when the pubs arrive.
  const sampling = !listed && (loading || locating) && origin !== null;
  const destination = categoryPriceIntent ? "price form" : "Pint Drop composer";
  const choose = `Choose one, search, or tap the map. Then we’ll open the ${destination}.`;
  return (
    <div className="logIntentFallback" role="status" aria-live="polite">
      <div>
        <div className="logIntentHead">
          <strong>
            {categoryPriceIntent ? "Pick a pub to log a price" : "Pick a pub to log a Pint Drop"}
          </strong>
          {onDismiss ? (
            <button
              type="button"
              className="logIntentClose"
              onClick={onDismiss}
              aria-label="Close the pub picker"
            >
              <X size={16} aria-hidden="true" />
            </button>
          ) : null}
        </div>
        <p className="description">
          {locating
            ? sampling ? `Finding your location and nearby pubs. ${choose}` : "Finding your location and nearby pubs…"
            : !listed && !sampling
            ? loading
              ? "Finding nearby pubs…"
              : `We won’t guess which pub you’re in. Search for it, or tap it on the map. Then we’ll open the ${destination}.`
            : origin === "user"
              ? `Nearest pubs to you first. ${choose}`
              : `Your location is unavailable. Nearest pubs to the map centre. ${choose}`}
        </p>
      </div>
      {sampling ? (
        <SampleSkeleton label={locating ? "Finding your location and nearby pubs" : "Finding nearby pubs"}>
          <ul className="logIntentNearbyList">
            {Array.from({ length: LOG_NEARBY_PICKER_LIMIT }, (_, row) => (
              <li key={row}>
                <button type="button" className="logIntentNearbyBtn">
                  <span>A nearby pub</span>
                  <span className="logIntentNearbyMeta">
                    <span className="logIntentNearbyDist">100 m</span>
                    <span>Price</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </SampleSkeleton>
      ) : null}
      {listed ? (
        /* U6e — only claim "nearby" when we actually have a location fix;
           the map-centre order names the map instead. */
        <ul
          className="logIntentNearbyList"
          aria-label={origin === "user" ? "Nearby pubs to log" : "Pubs near the map centre"}
        >
          {candidates.map((candidate) => {
            const dist =
              typeof candidate.distanceKm === "number" &&
              Number.isFinite(candidate.distanceKm)
                ? formatLogNearbyDistance(candidate.distanceKm)
                : "";
            return (
              <li key={candidate.id}>
                <button
                  type="button"
                  className="logIntentNearbyBtn"
                  onClick={() => onPickVenue(candidate.id)}
                  onPointerEnter={() => onPrefetchVenue(candidate.id)}
                  onTouchStart={() => onPrefetchVenue(candidate.id)}
                >
                  <span>{candidate.name}</span>
                  <span className="logIntentNearbyMeta">
                    {dist ? <span className="logIntentNearbyDist">{dist}</span> : null}
                    <span>{candidate.priceLabel}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {locationStatus === "unavailable" ? (
        <p className="description">We couldn’t get your location. Search for your pub instead.</p>
      ) : null}
      <div className="logIntentActions">
        <button type="button" className="addStopBtn" onClick={requestLocation} disabled={locationStatus === "requesting"}>
          {locationStatus === "requesting" ? "Finding you…" : "Near me"}
        </button>
        <button type="button" className="addStopBtn" onClick={onFocusSearch}>
          Search pubs
        </button>
        {!loading && !locating && filteredPubVenueCount === 0 ? (
          <button type="button" className="addStopBtn" onClick={onResetFilters}>
            Show all pubs
          </button>
        ) : null}
      </div>
    </div>
  );
}
