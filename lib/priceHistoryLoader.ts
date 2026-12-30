import { DAY_MS } from "@/lib/dayMs";
import { parsePriceHistory, priceHistoryRows, type PriceHistoryObservation } from "@/lib/priceHistory";
import { forgetSurfaceSnapshot, readSurfaceSnapshot, writeSurfaceSnapshot } from "@/lib/surfaceDataCache";
import { fetchPublicJson, NO_CONNECTION } from "@/lib/publicJsonLoader";

// Coalesce repeated openings of one sheet. A failed request can be retried.
type HistoryRequest = Promise<PriceHistoryObservation[]>;
const pending = new Map<string, HistoryRequest>();
const histories = new Map<string, HistoryRequest>();
const MAX_RECENT_VENUES = 64;

export function loadPriceHistory(venueId: string): Promise<PriceHistoryObservation[]> {
  const cached = histories.get(venueId) ?? pending.get(venueId);
  if (cached) return cached;
  const path = `/api/venue/${encodeURIComponent(venueId)}/history`;
  const here = (data: unknown) => parsePriceHistory(data).filter((row) => row.venueId === venueId);
  const request = fetchPublicJson(path).then((raw) => {
    const current = pending.get(venueId) === request;
    if (current) pending.delete(venueId);
    const rows = here(raw);
    if (!rows.length && priceHistoryRows(raw)?.length !== 0) {
      // Only dated history can survive an offline reload of the same tab.
      return raw === NO_CONNECTION ? here(readSurfaceSnapshot(path, DAY_MS)) : [];
    }
    if (!current) return rows;
    if (rows.length) writeSurfaceSnapshot(path, rows);
    else forgetSurfaceSnapshot(path);
    if (histories.size >= MAX_RECENT_VENUES) {
      const oldest = histories.keys().next();
      if (!oldest.done) histories.delete(oldest.value);
    }
    histories.set(venueId, request);
    return rows;
  });
  pending.set(venueId, request);
  return request;
}

export function resetPriceHistoryLoader(): void {
  pending.clear();
  histories.clear();
}
