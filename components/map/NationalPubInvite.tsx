"use client";

import { useState } from "react";

import MeetingInvite from "@/components/map/MeetingInvite";
import VenueImage from "@/components/media/VenueImage";
import { formatSelectionHint } from "@/lib/mapSelectionHistory";
import type { UkBasePub } from "@/lib/ukBasePubs";
import { venueShareMapUrl } from "@/lib/venueMapUrl";

export default function NationalPubInvite({ pub }: { pub: UkBasePub }) {
  const [value, setValue] = useState("");
  return (
    <MeetingInvite
      place={pub}
      venueId={pub.id}
      path={venueShareMapUrl(pub.id, formatSelectionHint(pub.lat, pub.lng))}
      picture={<VenueImage sources={[]} alt="" venueName={pub.name} />}
      value={value}
      onValueChange={setValue}
    />
  );
}
