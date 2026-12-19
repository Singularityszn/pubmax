"use client";

import { trackEvent } from "@/lib/analytics";
import { Navigation } from "lucide-react";
import { nativePlatform } from "@/lib/nativePlatform";
import { venueAddressLine } from "@/lib/routeStops";
import { venueDirectionsUrl } from "@/lib/venueJourney";
import type { Venue } from "@/lib/venues";

/** The pub's street, which opens a walking route. The sheet's one way to directions. */
export default function VenueDirectionsButton({ venue }: { venue: Pick<Venue, "name" | "address" | "latitude" | "longitude"> }) {
  const destination = { lat: venue.latitude, lng: venue.longitude };
  const street = venueAddressLine(venue.address ?? "");
  return (
    <a
      className="venueHeroWhere"
      href={venueDirectionsUrl(destination, null, { mode: "walking" })}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`${street ?? "Directions"}, walking route in Maps to ${venue.name}`}
      onClick={(event) => {
        trackEvent("pub_directions_clicked");
        const platform = nativePlatform();
        if (!platform || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        window.location.assign(venueDirectionsUrl(destination, null, { mode: "walking", platform }));
      }}
    >
      <Navigation size={18} aria-hidden="true" />
      <span>
        {street ?? "Directions"}{" "}
        <small>Walking route in Maps</small>
      </span>
    </a>
  );
}
