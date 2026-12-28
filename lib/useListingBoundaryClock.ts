"use client";

import { useEffect, useState } from "react";

/** Refresh an open listing view when a stated start or end arrives. */
export function useListingBoundaryClock(rows: readonly { startsAt?: string; endsAt?: string }[], now: number): number {
  const boundaries = [...new Set(rows.flatMap((row) => [row.startsAt, row.endsAt]).filter((value): value is string => Boolean(value)))].sort().join("|");
  const [boundaryNow, setBoundaryNow] = useState(0);
  useEffect(() => {
    const times = boundaries.split("|").map(Date.parse).filter(Number.isFinite).sort((a, b) => a - b);
    let timer: number;
    const tick = () => {
      const current = Date.now();
      setBoundaryNow(current);
      schedule(current);
    };
    // Use the same instant to refresh and schedule. A second read could skip an expiry.
    const schedule = (current: number) => {
      const next = times.find((time) => time > current);
      if (next === undefined) return;
      timer = window.setTimeout(tick, Math.min(next - current, 2_147_483_647));
    };
    // A phone can wake just before a deadline with a timer still counting from before it slept.
    // Recheck the next deadline on a fresh clock reading and catch up any missed boundary.
    const current = Date.now();
    if (times.some((time) => time > now && time <= current)) timer = window.setTimeout(tick, 0);
    else schedule(current);
    return () => window.clearTimeout(timer);
  }, [boundaries, now]);
  return Math.max(now, boundaryNow);
}
