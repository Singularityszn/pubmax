"use client";

import { Check, MapPinned, Stamp } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ICON_SIZE } from "@/lib/iconScale";
import { passportTrails } from "@/lib/passportTrails";
import { venueMapUrl } from "@/lib/venueMapUrl";
import { useStampVenue } from "./PassportStampArt";

function NextPub({ id }: { id: string }) {
  const slot = useRef<HTMLParagraphElement>(null);
  const venue = useStampVenue(slot, id);
  return <p ref={slot}>
    {venue?.id === id && <Link<string> prefetch={false} href={venueMapUrl(id)}>Next stop · {venue.name}</Link>}
  </p>;
}

export default function PassportTrailChoice({ visited }: { visited: readonly string[] }) {
  const [selected, choose] = useState("");
  const trails = passportTrails(visited);
  const trail = trails.find(item => item.id === selected) ?? trails[0];
  if (!trail) return <p>No trails available.</p>;
  return <div className="passportTrailChoice">
    <label>Choose a trail
      <select value={trail.id} onChange={event => choose(event.target.value)}>
        {trails.map(item => <option key={item.id} value={item.id}>{item.name} ({item.earned}/{item.total})</option>)}
      </select>
    </label>
    <div className="passportTrailMarks" aria-hidden="true">
      {trail.stops.map(stop => <span key={stop.venueId} data-earned={stop.visited || undefined}>
        {stop.visited ? <Check size={ICON_SIZE.control} /> : <Stamp size={ICON_SIZE.inline} />}
      </span>)}
    </div>
    <div aria-live="polite" aria-atomic="true">
      <strong>{trail.next ? `${trail.earned} of ${trail.total} places visited` : "Trail complete"}</strong>
      {trail.next && <NextPub id={trail.next} />}
    </div>
    <Button asChild variant="secondary">
      <Link<string> href={trail.mapHref} prefetch={false}>
        <MapPinned size={ICON_SIZE.inline} aria-hidden="true" />See the trail on the map
      </Link>
    </Button>
  </div>;
}
