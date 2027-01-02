"use client";

import { useOutListings } from "@/components/out/useOutListings";
import { outDates } from "@/lib/out/days";
import { outListingsHealth } from "@/lib/out/outStatus";
import type { OutDate } from "@/lib/out/types";
import { filterTonightPubSurfaceRows } from "@/lib/tonightOutListings";
import type { WhatsOnRow } from "@/lib/whatsOn";

/** One chosen night's listings. Tonight has its own reads, so null asks for nothing. */
export function useVibesDay(day: OutDate | null, now: number): {
  rows: WhatsOnRow[]; loading: boolean; failed: boolean; retry: () => void;
} {
  const night = useOutListings(day ?? outDates(now)[0]!, undefined, { vibesOnly: true, enabled: day !== null });
  if (day === null) return { rows: [], loading: false, failed: false, retry: night.retry };
  return {
    rows: filterTonightPubSurfaceRows(night.body?.events ?? [], now),
    loading: night.pending,
    failed: night.failed || (night.body !== null && outListingsHealth(night.body).status === "degraded"),
    retry: night.retry,
  };
}
