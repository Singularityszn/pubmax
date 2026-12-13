"use client";

import { useEffect, useMemo, useState } from "react";

import { cheaperNowLine, priceFallFor } from "@/lib/priceFall";
import { formatFreshness, type SummaryDrop } from "@/lib/venues";

const CLOCK_TICK_MS = 60_000;

/** One line under the sheet's pint price when a trusted Pint Drop shows a fall. */
export default function VenueCheaperNow({ venueId, drops }: { venueId: string; drops: readonly SummaryDrop[] }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), CLOCK_TICK_MS);
    return () => clearInterval(timer);
  }, []);
  const fall = useMemo(() => priceFallFor(venueId, drops, now), [venueId, drops, now]);
  if (!fall) return null;
  const freshness = formatFreshness(fall.loggedAt, now);
  return (
    <p className="venueCheaperNow" data-price-fall="">
      <strong>{cheaperNowLine(fall)}</strong>
      <small>{freshness ? `${fall.drink} · ${freshness}` : fall.drink}</small>
    </p>
  );
}
