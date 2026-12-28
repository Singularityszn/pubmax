"use client";

import { useEffect, useState } from "react";
import { isPlannablePubId, repeatPubArea, type RepeatPub } from "@/lib/repeatNight";
import { discardBody } from "@/lib/responseBody";
import { isNonPublicVenue } from "@/lib/venueKindFilters";
import { pubClosureLabel } from "@/lib/verifiedClosedPubs";

type Listing = { name: string; area: string } | "missing" | "failed";

async function listing(id: string, signal: AbortSignal): Promise<Listing> {
  if (!isPlannablePubId(id) || pubClosureLabel(id)) return "missing";
  try {
    const response = await fetch(`/api/venue/${encodeURIComponent(id)}`, { signal });
    if (!response.ok) {
      discardBody(response);
      return response.status === 404 ? "missing" : "failed";
    }
    const { venue } = await response.json();
    if (venue?.id !== id || typeof venue.name !== "string" || !venue.name.trim()) return "missing";
    if (isNonPublicVenue({ venueId: id, name: venue.name })) return "missing";
    return { name: venue.name, area: repeatPubArea(id, venue.primaryBorough) };
  } catch {
    return "failed";
  }
}

export function useRepeatPubs(pubs: RepeatPub[]) {
  const [rows, setRows] = useState<Map<string, Listing>>(new Map());
  const [attempt, setAttempt] = useState(0);
  const ids = JSON.stringify(pubs.map(pub => pub.venueId));
  useEffect(() => {
    const controller = new AbortController();
    const keys = JSON.parse(ids) as string[];
    void Promise.all(keys.map(async id => [id, await listing(id, controller.signal)] as const)).then(entries => {
      if (!controller.signal.aborted) setRows(new Map(entries));
    });
    return () => controller.abort();
  }, [ids, attempt]);
  const checked = pubs.map(pub => {
    const row = rows.get(pub.venueId);
    return {
      ...pub, ...(typeof row === "object" ? row : {}),
      issue: row === "missing" ? pubClosureLabel(pub.venueId) ?? "No longer listed" : null,
      failed: row === "failed", checking: !row,
    };
  });
  return { checked, retry: () => setAttempt(value => value + 1) };
}
