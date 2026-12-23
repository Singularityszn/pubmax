"use client";

import { useEffect, useState } from "react";

import { repeatPubArea } from "@/lib/repeatNight";
import { discardBody } from "@/lib/responseBody";

export type MeetingPub = { area: string; point: { lat: number; lng: number } | null };

/** Where the meeting pub is. A read that fails gives no directions and never a guess. */
export function useMeetingPub(venueId: string): MeetingPub | null {
  const [read, setRead] = useState<(MeetingPub & { venueId: string }) | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void fetch(`/api/venue/${encodeURIComponent(venueId)}`, { signal: controller.signal }).then(async (response) => {
      if (!response.ok) return discardBody(response);
      const { venue } = await response.json() as { venue?: { primaryBorough?: string; latitude?: number; longitude?: number } };
      const point = Number.isFinite(venue?.latitude) && Number.isFinite(venue?.longitude)
        ? { lat: venue!.latitude!, lng: venue!.longitude! } : null;
      setRead({ venueId, area: repeatPubArea(venueId, venue?.primaryBorough), point });
    }).catch(() => undefined);
    return () => controller.abort();
  }, [venueId]);
  return read?.venueId === venueId ? read : null;
}
