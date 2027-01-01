"use client";

import Image from "next/image";
import { createContext, useContext, useEffect, useState } from "react";
import PlacePhoto from "@/components/listing/PlacePhoto";
import type { PlacePhoto as PubPhoto } from "@/components/listing/placePhotoRules";
import InvitePhoto from "@/components/plan/InvitePhoto";
import VenueImage from "@/components/media/VenueImage";
import type { Venue } from "@/lib/venues";
import { discardBody } from "@/lib/responseBody";
import PlanArch from "./PlanArch";

export type PubPhotos = Record<string, PubPhoto>;
export const VibesPhotos = createContext<PubPhotos>({});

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
        const { venue } = await response.json() as { venue?: Venue };
        return venue?.id === id ? venue : null;
      }).catch(() => null);
      reads.set(id, read);
      void read.then((venue) => { if (!venue) reads.delete(id); });
    }
    void read.then((venue) => { if (active) setHeld({ id, venue }); });
    return () => { active = false; };
  }, [id]);
  return held?.id === id ? held?.venue ?? null : null;
}

export default function VibesCover({ title, venueId, coverUrl, venue, featured }: {
  title: string; venueId?: string | null; coverUrl?: string | null; venue: Venue | null; featured?: boolean;
}) {
  const photos = useContext(VibesPhotos);
  const photo = venueId && Object.hasOwn(photos, venueId) ? photos[venueId] : null;
  const sizes = featured ? "(max-width: 768px) 100vw, 560px" : "120px";
  const art = <PlanArch name={venueId || title} wide={featured} />;
  return <InvitePhoto className="vibesCover" key={coverUrl || photo?.key || venue?.imageUrl} fallback={art}>
    {coverUrl ? <Image src={coverUrl} alt="" width={720} height={352} unoptimized />
      : photo ? <PlacePhoto photo={photo} sizes={sizes} />
      : venue?.imageUrl ? <VenueImage sources={[{ url: venue.imageUrl, provenance: "chain" }]} alt="" credit="icon"
        width={featured ? 720 : 120} height={featured ? 352 : 120} sizes={sizes} maxWidth={featured ? 1080 : 384} unavailableFallback={art} />
      : null}
  </InvitePhoto>;
}
