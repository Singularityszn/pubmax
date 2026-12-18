import { pintObservationTime } from "@/lib/comparablePint.mjs";
import {
  selectedComparableVenuePint,
  selectedVenuePintEvidence,
  type ComparablePintVenue,
} from "@/lib/comparableVenuePint";

/** When the pint a pub's page shows was last read, or null when it records no read. */
export function venueReadTime(venue: ComparablePintVenue): number | null {
  const selected = selectedComparableVenuePint(venue, null, false) ?? selectedVenuePintEvidence(venue);
  return pintObservationTime(selected.priceObservedAt);
}

/** The newest read among a page's prices, as its lastmod. Undefined when none is dated or all lie ahead of now. */
export function newestReadDate(
  reads: Iterable<number | string | null | undefined>,
  now = Date.now(),
): Date | undefined {
  let newest: number | null = null;
  for (const read of reads) {
    const time = typeof read === "number" ? read : pintObservationTime(read ?? null);
    if (time === null || time > now) continue;
    if (newest === null || time > newest) newest = time;
  }
  return newest === null ? undefined : new Date(newest);
}
