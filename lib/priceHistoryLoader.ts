import { parsePriceHistory, type PriceHistoryObservation } from "@/lib/priceHistory";
import { fetchPublicJson, hasPublicJsonRows } from "@/lib/publicJsonLoader";

// Coalesce repeated openings of one sheet. A failed request can be retried.
const histories = new Map<string, Promise<PriceHistoryObservation[]>>();
const MAX_RECENT_VENUES = 64;

export function loadPriceHistory(venueId: string): Promise<PriceHistoryObservation[]> {
  const cached = histories.get(venueId);
  if (cached) return cached;
  const request = fetchPublicJson(`/api/venue/${encodeURIComponent(venueId)}/history`).then((raw) => {
    if (!hasPublicJsonRows(raw, "observations")) {
      if (histories.get(venueId) === request) histories.delete(venueId);
      return [];
    }
    return parsePriceHistory(raw).filter((row) => row.venueId === venueId);
  });
  if (histories.size >= MAX_RECENT_VENUES) {
    const oldest = histories.keys().next();
    if (!oldest.done) histories.delete(oldest.value);
  }
  histories.set(venueId, request);
  return request;
}

export function resetPriceHistoryLoader(): void {
  histories.clear();
}
