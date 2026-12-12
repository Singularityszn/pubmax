"use client";

import { useEffect, useState } from "react";

/** Refresh an open listing view when a stated start or end arrives. */
export function useListingBoundaryClock(rows: readonly { startsAt?: string; endsAt?: string }[], now: number): number {
  const boundaries = [...new Set(rows.flatMap((row) => [row.startsAt, row.endsAt]).filter((value): value is string => Boolean(value)))].sort().join("|");
  const [boundaryNow, setBoundaryNow] = useState(0);
  useEffect(() => {
    const times = boundaries.split("|").map(Date.parse).filter(Number.isFinite).sort((a, b) => a - b);
    let timer: number;
    const schedule = () => {
      const current = Date.now();
      const next = times.find((time) => time > current);
      if (next === undefined) return;
      timer = window.setTimeout(() => { setBoundaryNow(Date.now()); schedule(); }, Math.min(next - current, 2_147_483_647));
    };
    schedule();
    return () => window.clearTimeout(timer);
  }, [boundaries]);
  return Math.max(now, boundaryNow);
}
