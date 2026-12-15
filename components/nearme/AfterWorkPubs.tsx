"use client";

import Link from "next/link";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { haversineMeters } from "@/lib/greatCircle.mjs";
import { londonVenueIdFor } from "@/lib/londonVenueShards";
import type { DeskCard } from "@/lib/nearDesk";
import type { ShortlistOption } from "@/lib/planShortlist";
import { venueDirectionsUrl } from "@/lib/venueJourney";

const PUBS = ["venue-lorfew", "venue-j1uqi9"] as const;
const comparison = encodeURIComponent(PUBS.join(","));

function isNearbyPair(desk: DeskCard, pubs: ShortlistOption[]) {
  return Array.isArray(pubs) && pubs.length === PUBS.length && PUBS.every((id, index) => {
    const pub = pubs[index];
    if (pub?.venueId !== id || !pub.venueName?.trim() || !Number.isFinite(pub.lat) || !Number.isFinite(pub.lng)) return false;
    const distance = haversineMeters(desk.lat, desk.lng, pub.lat, pub.lng);
    return Number.isFinite(distance) && distance <= 500;
  });
}

export default function AfterWorkPubs({ desk }: { desk: DeskCard }) {
  const [choices, setChoices] = useState<"idle" | "loading" | "unavailable" | ShortlistOption[]>("idle");
  if (desk.id !== londonVenueIdFor("w217340531") ||
    !desk.verifiedWorkAccess.some((item) => item.dayPassEndsAtLocal === "18:00")) return null;

  async function findPubs() {
    setChoices("loading");
    try {
      const response = await fetch(`/api/plans/shortlist?comparison=${comparison}`, { cache: "no-store" });
      const options = response.ok ? (await response.json()).options : null;
      setChoices(isNearbyPair(desk, options) ? options : "unavailable");
    } catch {
      setChoices("unavailable");
    }
  }

  return (
    <div className="ndnAfterWork">
      {Array.isArray(choices) ? <>
        <strong>Desk at four. Mates at six.</strong>
        <span>Check the walk and opening times. Agree a time with your mates.</span>
        {choices.map((pub) => (
          <a key={pub.venueId} href={venueDirectionsUrl(pub, desk, { mode: "walking" })}
            target="_blank" rel="noopener noreferrer">Walk to {pub.venueName}</a>
        ))}
        <Link<string> href={`/plan?shortlist=1&comparison=${comparison}`} prefetch={false}>Start a pub vote</Link>
      </> : <>
        {choices === "unavailable" ? <span role="status">Couldn’t confirm both pubs nearby.</span> : null}
        <Button type="button" variant="secondary" disabled={choices === "loading"} onClick={() => void findPubs()}>
          {choices === "loading" ? "Checking pubs…" : choices === "unavailable" ? "Try the pubs again" : "Pick a pub for 6 pm"}
        </Button>
      </>}
    </div>
  );
}
