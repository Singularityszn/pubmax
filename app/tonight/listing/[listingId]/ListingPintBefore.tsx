"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { PintPriceBadge } from "@/components/PriceBadge";
import { listingHasStarted } from "@/lib/listingTiming";
import { venueMapUrl } from "@/lib/venueMapUrl";
import type { WhatsOnPintBefore } from "@/lib/whatsOn";

export default function ListingPintBefore({ pintBefore, startsAt, renderedAt }: {
  pintBefore: WhatsOnPintBefore; startsAt?: string; renderedAt: number;
}) {
  const [now, setNow] = useState(renderedAt);
  useEffect(() => {
    const current = Date.now();
    const start = Date.parse(startsAt ?? "");
    const read = () => setNow(Date.now());
    const first = window.setTimeout(read, 0);
    if (!Number.isFinite(start) || start <= current) return () => window.clearTimeout(first);
    let timer: number;
    const schedule = () => {
      const remaining = start - Date.now();
      if (remaining <= 0) { setNow(Date.now()); return; }
      timer = window.setTimeout(schedule, Math.min(remaining, 2_147_483_647));
    };
    schedule();
    window.addEventListener("focus", read);
    return () => { window.clearTimeout(first); window.clearTimeout(timer); window.removeEventListener("focus", read); };
  }, [startsAt]);
  if (listingHasStarted({ startsAt }, now)) return null;
  return <section className="listingBlock" aria-labelledby="listing-pint-before">
    <h2 id="listing-pint-before">A pint before</h2>
    <Link<string> className="listingBefore pressable" href={venueMapUrl(pintBefore.venueId)} prefetch={false}>
      <span><b>{pintBefore.name}</b><span className="listingMuted">{pintBefore.walkMinutes} min walk</span></span>
      <PintPriceBadge priceGbp={pintBefore.priceGbp} venueId={pintBefore.venueId} />
    </Link>
  </section>;
}
