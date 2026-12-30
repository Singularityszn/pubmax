"use client";

import { Bookmark, Heart, Share } from "lucide-react";

import { IconButton } from "@/components/ui/icon-button";
import type { useVenueQuickLists } from "@/components/savedpubs/useVenueQuickLists";
import { SAVED_HOME, squash, throwTo } from "@/lib/motionPath";
import { BEEN_HERE_LIST } from "@/lib/beenHere";
import { ICON_SIZE } from "@/lib/iconScale";
import { WANT_TO_VISIT_LIST } from "@/lib/savedListPolicy";
import type { Venue } from "@/lib/venues";

/** Been here, Want to visit and Share, over the sheet's photo. */
export default function VenueHeroActions({ venue, shareVenue, lists }: {
  lists: ReturnType<typeof useVenueQuickLists>;
  venue: Venue;
  shareVenue: () => Promise<void>;
}) {
  const { savedIn, busy, toggle } = lists;
  const been = savedIn?.includes(BEEN_HERE_LIST) ?? false;
  const wanted = savedIn?.includes(WANT_TO_VISIT_LIST) ?? false;
  const waiting = busy || savedIn === null;

  const press = async (icon: Element | null, list: string) => {
    if (waiting) return;
    squash(icon);
    if (await toggle(list)) throwTo(icon, SAVED_HOME);
  };

  return (
    <div className="venueHeroActions" role="group" aria-label={`${venue.name} actions`}>
      <IconButton
        aria-label={`Been here: ${venue.name}`}
        aria-pressed={been}
        aria-disabled={waiting || undefined}
        data-venue-been=""
        onClick={(event) => void press(event.currentTarget.querySelector("svg"), BEEN_HERE_LIST)}
      >
        <Heart size={ICON_SIZE.control} fill={been ? "currentColor" : "none"} aria-hidden="true" />
      </IconButton>
      <IconButton
        aria-label={`Want to visit: ${venue.name}`}
        aria-pressed={wanted}
        aria-disabled={waiting || undefined}
        data-venue-want=""
        onClick={(event) => void press(event.currentTarget.querySelector("svg"), WANT_TO_VISIT_LIST)}
      >
        <Bookmark size={ICON_SIZE.control} fill={wanted ? "currentColor" : "none"} aria-hidden="true" />
      </IconButton>
      <IconButton aria-label={`Share ${venue.name}`} data-venue-share="" onClick={() => { void shareVenue(); }}>
        <Share size={ICON_SIZE.control} aria-hidden="true" />
      </IconButton>
    </div>
  );
}
