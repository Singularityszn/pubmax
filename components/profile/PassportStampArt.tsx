"use client";

import Image from "next/image";
import { useEffect, useMemo, useState, type RefObject } from "react";

import VenueImage from "@/components/media/VenueImage";
import { beermatArea, stampPlace, stampPubName } from "@/lib/passportStamps";
import type { PassportVenue } from "@/lib/profilePassport";
import { warmVenueDetail } from "@/lib/warmVenueDetail";
import type { Venue } from "@/lib/venues";

import { beermatImageUrl } from "./PassportBeermatArt";

/** The pub's public record, read once its frame is near the screen. Null when there is none to read. */
export function useStampVenue(slot: RefObject<HTMLElement | null>, venueId: string): Venue | null | undefined {
  const [read, setRead] = useState<{ venueId: string; venue: Venue | null }>();
  useEffect(() => {
    const node = slot.current;
    if (!node) return;
    let live = true;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      void warmVenueDetail(venueId).then((detail) => {
        if (live) setRead({ venueId, venue: detail.status === "found" ? detail.venue : null });
      });
    }, { rootMargin: "200px" });
    observer.observe(node);
    return () => {
      live = false;
      observer.disconnect();
    };
  }, [slot, venueId]);
  return read?.venueId === venueId ? read.venue : undefined;
}

/** The pub's photo with its beermat laid on the corner. With no photo, the beermat takes the frame. */
export function StampArt({ visit, venue, sizes }: {
  visit: PassportVenue;
  venue: Venue | null | undefined;
  sizes: string;
}): React.JSX.Element {
  const name = venue?.name || stampPubName(visit);
  const area = (venue && beermatArea(visit.venueId, venue)) || stampPlace(visit.venueId)?.name || "";
  const read = venue !== undefined;
  const mat = useMemo(() => (read ? beermatImageUrl(name, area) : ""), [read, name, area]);
  const drawn = (className: string, alt: string) => mat ? (
    <Image unoptimized draggable={false} className={className} src={mat} width={320} height={320} alt={alt} />
  ) : null;
  return (
    <div className="passportArt" data-read={read || undefined}>
      <div className="passportArtFrame">
        {read ? (
          <VenueImage
            sources={[{ url: venue?.imageUrl, provenance: "chain" }]}
            alt={`${name}, photo`}
            credit="icon"
            fill
            frame="cover"
            fit="cover"
            sizes={sizes}
            maxWidth={640}
            unavailableFallback={drawn("passportArtMat", `Illustrated beermat for ${name}`)}
          />
        ) : null}
      </div>
      {drawn("passportArtCoaster", "")}
    </div>
  );
}

