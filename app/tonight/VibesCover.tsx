"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import VenueImage from "@/components/media/VenueImage";
import type { Venue } from "@/lib/venues";
import { discardBody } from "@/lib/responseBody";
import PlanArch from "./PlanArch";

const reads = new Map<string, Promise<Venue | null>>();

export function useVibesVenue(id: string | null): Venue | null {
  const [held, setHeld] = useState<{ id: string; venue: Venue | null } | null>(null);
  useEffect(() => {
    if (!id) return;
    let active = true;
    let read = reads.get(id);
    if (!read) {
      read = fetch(`/api/venue/${encodeURIComponent(id)}`).then(async (response) => {
        if (!response.ok) { discardBody(response); return null; }
        return (await response.json() as { venue?: Venue }).venue ?? null;
      }).catch(() => null);
      reads.set(id, read);
      void read.then((venue) => { if (!venue) reads.delete(id); });
    }
    void read.then((venue) => { if (active) setHeld({ id, venue }); });
    return () => { active = false; };
  }, [id]);
  return held?.id === id ? held?.venue ?? null : null;
}

export default function VibesCover({ title, coverUrl, venue, status }: {
  title: string; coverUrl?: string | null; venue: Venue | null; status?: string;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  return <div className="vibesCover">
    {coverUrl && failed !== coverUrl ? <Image src={coverUrl} alt="" width={120} height={120} unoptimized onError={() => setFailed(coverUrl)} />
      : venue?.imageUrl ? <VenueImage sources={[{ url: venue.imageUrl, provenance: "chain" }]} alt="" credit="icon" width={120} height={120} sizes="120px" maxWidth={384} />
        : <PlanArch letter={title.trim().charAt(0).toLocaleUpperCase("en-GB") || "P"} />}
    {status ? <span className="vibesStatus" data-status={status}>{status === "hosting" ? "Hosting" : status === "going" ? "Going" : status === "invited" ? "Invited" : "Maybe"}</span> : null}
  </div>;
}
