"use client";

import type { Route } from "next";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { nativePlatform } from "@/lib/nativePlatform";
import { venueDirectionsUrl } from "@/lib/venueJourney";
import type { VibesNight } from "@/lib/vibes";
import { useVibesVenue } from "./VibesCover";

export default function LiveNightActions({ stop, href, featured }: { stop: VibesNight["nextStop"]; href: Route; featured: boolean }) {
  const venue = useVibesVenue(stop?.venueId ?? null);
  const destination = venue && Number.isFinite(venue.latitude) && Number.isFinite(venue.longitude)
    ? { lat: venue.latitude, lng: venue.longitude } : null;
  return <>
    {destination && <Button variant={featured ? "primary" : "secondary"} shape="pill" asChild>
      <a href={venueDirectionsUrl(destination, null, { mode: "walking", platform: nativePlatform() })}
        target="_blank" rel="noopener noreferrer">Get directions</a>
    </Button>}
    <Button variant={destination ? "ghost" : featured ? "primary" : "secondary"} shape="pill" asChild>
      <Link<string> href={href} prefetch={false}>Open Night mode</Link>
    </Button>
  </>;
}
