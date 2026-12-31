"use client";

import { ICON_SIZE } from "@/lib/iconScale";
import {
  Footprints,
  LocateFixed,
  Navigation,
  TrainFront,
} from "lucide-react";

import { useVenueJourney } from "@/components/map/useVenueJourney";
import { countVenueSignal } from "@/lib/venueCounts";
import {
  venueDirectionsUrl,
  type JourneyPoint,
} from "@/lib/venueJourney";

import "./venueGettingThere.css";

export type LocationRequestStatus = "idle" | "requesting" | "unavailable";

type VenueGettingThereProps = {
  venueId: string;
  userLocation: JourneyPoint | null;
  venueLocation: JourneyPoint;
  londonTransit: boolean;
  locationRequestStatus: LocationRequestStatus;
  onRequestLocation: () => void;
  onClearLocation: () => void;
};

export default function VenueGettingThere({
  venueId,
  userLocation,
  venueLocation,
  londonTransit,
  locationRequestStatus,
  onRequestLocation,
  onClearLocation,
}: VenueGettingThereProps) {
  const journey = useVenueJourney(
    userLocation,
    venueLocation,
    londonTransit,
  );
  const venueOnlyDirectionsHref = venueDirectionsUrl(venueLocation, null);

  if (!userLocation) {
    const locationStatusMessage =
      locationRequestStatus === "requesting"
        ? "Finding your location."
        : locationRequestStatus === "unavailable"
          ? "Couldn't get your location. Try again."
          : "";
    return (
      <section className="venueGettingThere" aria-label="Getting there">
        <span className="venueGettingThere__eyebrow">From you</span>
        <span className="venueGettingThere__srOnly" role="status" aria-live="polite">
          {locationStatusMessage}
        </span>
        <p className="venueGettingThere__privacy">
          We don&rsquo;t save your location. We send an approximate point to CityMCP for routes.
        </p>
        <button
          type="button"
          className="venueGettingThere__location"
          onClick={onRequestLocation}
          disabled={locationRequestStatus === "requesting"}
        >
          <LocateFixed size={16} aria-hidden="true" />
          {locationRequestStatus === "requesting"
            ? "Finding your location…"
            : locationRequestStatus === "unavailable"
              ? "Try again"
              : "Use my location"}
        </button>
        <a
          className="venueGettingThere__venueMaps"
          href={venueOnlyDirectionsHref}
          onClick={() => countVenueSignal(venueId, "directions")}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Open in Google Maps without sharing your location"
        >
          <Navigation size={ICON_SIZE.inline} aria-hidden="true" />
          Open in Maps
        </a>
      </section>
    );
  }

  const directionsHref = venueDirectionsUrl(venueLocation, userLocation);
  const showTflEmpty =
    londonTransit &&
    (journey.status === "idle" ||
      journey.status === "empty" ||
      journey.status === "error");

  return (
    <section className="venueGettingThere" aria-label="Getting there">
      <div className="venueGettingThere__head">
        <span className="venueGettingThere__eyebrow">From you</span>
        <div className="venueGettingThere__actions">
          <a
            className="venueGettingThere__maps"
            href={directionsHref}
            onClick={() => countVenueSignal(venueId, "directions")}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Open directions from your location in Google Maps"
          >
            <Navigation size={ICON_SIZE.inline} aria-hidden="true" />
            Maps
          </a>
          <button
            type="button"
            className="venueGettingThere__forget"
            onClick={onClearLocation}
          >
            Forget
          </button>
        </div>
      </div>
      <div className="venueGettingThere__routes" aria-live="polite">
        {journey.walkMinutes !== null ? (
          <span className="venueGettingThere__route">
            <Footprints size={16} aria-hidden="true" />
            <strong>Walk</strong>
            <span aria-hidden="true">·</span>
            <span>~{journey.walkMinutes} min</span>
          </span>
        ) : null}
        {londonTransit ? (
          <span className="venueGettingThere__route venueGettingThere__route--tfl">
            <TrainFront size={16} aria-hidden="true" />
            <strong>TfL</strong>
            <span aria-hidden="true">·</span>
            <span>
              {journey.status === "loading"
                ? "Checking…"
                : journey.bestSummary ??
                  (showTflEmpty ? "No TfL route" : "Checking…")}
            </span>
          </span>
        ) : null}
      </div>
      {journey.status === "error" ? (
        <button
          type="button"
          className="venueGettingThere__retry"
          onClick={journey.retry}
        >
          Try again
        </button>
      ) : null}
      <p className="venueGettingThere__privacy">
        We don&rsquo;t save your location. We send an approximate point to CityMCP for each route.
        Forget clears it here, but not requests already sent or your browser permission.
        Google gets it only if you open Maps.
      </p>
    </section>
  );
}
