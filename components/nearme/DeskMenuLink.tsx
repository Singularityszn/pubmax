"use client";

import Link from "next/link";
import { londonMenuPlace } from "@/lib/londonMenuPlaces";
import type { DeskCard } from "@/lib/nearDesk";

export default function DeskMenuLink({ card }: { card: DeskCard }) {
  const place = londonMenuPlace(card.id);
  if (place?.kind !== "cafe" || card.kind !== "cafe" || place.name !== card.name) return null;
  return <Link className="nmnRetry ndnDirections" href={`/pubs/${encodeURIComponent(place.id)}`}
    prefetch={false} aria-label={`Drinks menu at ${place.name}`}>Drinks menu</Link>;
}
