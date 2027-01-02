"use client";

import type { CityId } from "@/lib/cities";
import { useOutListings } from "@/components/out/useOutListings";
import { outDates } from "@/lib/out/days";
import { outListingsHealth } from "@/lib/out/outStatus";
import type { OutDate } from "@/lib/out/types";
import { filterTonightPubSurfaceRows } from "@/lib/tonightOutListings";
import type { WhatsOnRow } from "@/lib/whatsOn";

/** One night's listings in one city. Null asks for nothing. A rough `near` point keeps the closest ones. */
export function useVibesDay(day: OutDate | null, now: number, city: CityId | undefined, near: string | null): {
  rows: WhatsOnRow[]; more?: boolean; loading: boolean; failed: boolean; retry: () => void;
} {
  const night = useOutListings(day ?? outDates(now)[0]!, city, { vibesOnly: true, near, enabled: day !== null });
  if (day === null) return { rows: [], loading: false, failed: false, retry: night.retry };
  return {
    rows: filterTonightPubSurfaceRows(night.body?.events ?? [], now),
    more: night.body?.more,
    loading: night.pending,
    failed: night.failed || (night.body !== null && outListingsHealth(night.body).status === "degraded"),
    retry: night.retry,
  };
}
