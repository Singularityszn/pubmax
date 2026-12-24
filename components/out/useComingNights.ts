"use client";

import { useOutListings } from "@/components/out/useOutListings";
import { filterTonightPubSurfaceRows } from "@/lib/tonightOutListings";
import type { WhatsOnRow } from "@/lib/whatsOn";

/** Tomorrow's and the weekend's listings, read only when tonight is thin. */
export function useComingNights(enabled: boolean, now: number): {
  rows: WhatsOnRow[]; loading: boolean; failed: boolean; retry: () => void;
} {
  const tomorrow = useOutListings("tomorrow", undefined, { vibesOnly: true, enabled });
  const weekend = useOutListings("weekend", undefined, { vibesOnly: true, enabled });
  return {
    rows: enabled ? filterTonightPubSurfaceRows([tomorrow, weekend].flatMap((day) => day.body?.events ?? []), now) : [],
    loading: enabled && (tomorrow.pending || weekend.pending),
    failed: enabled && (tomorrow.failed || weekend.failed),
    retry: () => { tomorrow.retry(); weekend.retry(); },
  };
}
