"use client";

import dynamic from "next/dynamic";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import type { PassportVenue } from "@/lib/profilePassport";
import { scrollMotionBehavior } from "@/lib/scrollMotion";
import { isNonPublicVenue } from "@/lib/venueKindFilters";

const Beermats = dynamic(() => import("@/components/profile/PassportBeermats"), {
  loading: () => <p role="status">Opening beermats…</p>,
});

type Offer = { visit: PassportVenue } | { collection: readonly PassportVenue[] };

function revealOnOpen(slot: HTMLDivElement | null) {
  slot?.scrollIntoView({ block: "nearest", behavior: scrollMotionBehavior() });
}

export default function BeermatOffer(props: Offer) {
  const [open, setOpen] = useState(false);
  const single = "visit" in props;
  const venues = (single ? [props.visit] : props.collection).filter(
    ({ venueId, venueName }) => !isNonPublicVenue({ venueId, name: venueName }),
  );
  if (venues.length === 0) return null;
  const label = single ? "Keep a beermat" : "Your beermats";
  const close = single ? "Close beermat" : "Close beermats";
  const preview = open ? <Beermats venues={venues} compact={single} /> : null;

  return (
    <div>
      <Button type="button" variant={single ? "ghost" : "secondary"} aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? close : label}
      </Button>
      {single && preview ? <div ref={revealOnOpen} className="visitBeermatSlot">{preview}</div> : preview}
    </div>
  );
}
