"use client";

import { buttonVariants } from "@/components/ui/button";
import { trackEvent } from "@/lib/analytics";
import { Navigation } from "lucide-react";
import { nativePlatform } from "@/lib/nativePlatform";
import { countVenueSignal } from "@/lib/venueCounts";
import { venueAddressLine } from "@/lib/routeStops";
import { venueDirectionsUrl } from "@/lib/venueJourney";
import type { Venue } from "@/lib/venues";

/** The pub's street, which opens a walking route. The sheet's one way to directions. */
export default function VenueDirectionsButton({
  venue,
  compact = false,
  address = compact ? null : venueAddressLine(venue.address ?? ""),
}: {
  venue: Pick<Venue, "name" | "latitude" | "longitude"> & { id: string | undefined; address?: string };
  compact?: boolean;
  address?: string | null;
}) {
  const destination = { lat: venue.latitude, lng: venue.longitude };
  return (
    <a
      className={compact ? buttonVariants({ shape: "pill" }) : "venueHeroWhere"}
      href={venueDirectionsUrl(destination, null, { mode: "walking" })}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`${address ? address + ", " : ""}Walking directions to ${venue.name} in Maps`}
      onClick={(event) => {
        trackEvent("pub_directions_clicked");
        countVenueSignal(venue.id, "directions");
        const platform = nativePlatform();
        if (!platform || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        window.location.assign(venueDirectionsUrl(destination, null, { mode: "walking", platform }));
      }}
    >
      <Navigation size={18} aria-hidden="true" />
      <span>{compact ? "Directions" : address ? <>{address} <small>Walking directions</small></> : "Walking directions"}</span>
    </a>
  );
}
