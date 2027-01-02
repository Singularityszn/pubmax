"use client";

import type { MouseEvent } from "react";

import { buttonVariants } from "@/components/ui/button";
import { trackEvent } from "@/lib/analytics";
import { ICON_SIZE } from "@/lib/iconScale";
import { Navigation } from "lucide-react";
import { startLiveWalk, type WalkTarget } from "@/lib/liveWalk";
import { requestMobileSheetDismiss } from "@/lib/mobileSheetDismiss";
import { nativePlatform } from "@/lib/nativePlatform";
import { countVenueSignal } from "@/lib/venueCounts";
import { venueAddressLine } from "@/lib/routeStops";
import { venueDirectionsUrl } from "@/lib/venueJourney";
import type { Venue } from "@/lib/venues";

const SECOND_TAP_MS = 400;

/** The card closes under the finger, so a double tap would open whatever pub is behind it. */
function dropSecondTap(): void {
  const drop = (event: Event) => {
    event.stopPropagation();
    event.preventDefault();
  };
  window.addEventListener("click", drop, true);
  window.setTimeout(() => window.removeEventListener("click", drop, true), SECOND_TAP_MS);
}

/** Starts the walk on our own map. False leaves the link to open Maps. */
export function walkOnMap(event: MouseEvent, target: WalkTarget): boolean {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !startLiveWalk(target)) return false;
  event.preventDefault();
  dropSecondTap();
  requestMobileSheetDismiss(() => {});
  return true;
}

/** The pub's street, which starts the walk there. The sheet's one way to directions. */
export default function VenueDirectionsButton({
  venue,
  compact = false,
  onStart,
  address = compact ? null : venueAddressLine(venue.address ?? ""),
}: {
  venue: Pick<Venue, "name" | "latitude" | "longitude"> & { id: string | undefined; address?: string };
  /** `icon` is for a list, where each row has its own directions. */
  compact?: boolean | "icon";
  address?: string | null;
  onStart?: () => void;
}) {
  const destination = { lat: venue.latitude, lng: venue.longitude };
  return (
    <a
      className={compact === "icon" ? buttonVariants({ variant: "ghost", size: "icon" }) : compact ? buttonVariants({ shape: "pill" }) : "venueHeroWhere"}
      href={venueDirectionsUrl(destination, null, { mode: "walking" })}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`${address ? address + ", " : ""}Walking directions to ${venue.name}`}
      onClick={(event) => {
        trackEvent("pub_directions_clicked");
        countVenueSignal(venue.id, "directions");
        if (walkOnMap(event, { id: venue.id, name: venue.name, latitude: venue.latitude, longitude: venue.longitude })) {
          onStart?.();
          return;
        }
        const platform = nativePlatform();
        if (!platform || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        window.location.assign(venueDirectionsUrl(destination, null, { mode: "walking", platform }));
      }}
    >
      <Navigation size={ICON_SIZE.inline} aria-hidden="true" />
      {compact !== "icon" && <span>{compact ? "Directions" : address ? <>{address} <small>Walking directions</small></> : "Walking directions"}</span>}
    </a>
  );
}
