/** Whether an exact start has already arrived. Date-only listings stay unspecified. */
export function listingHasStarted(row: { startsAt?: string }, now: number): boolean {
  const start = Date.parse(row.startsAt ?? "");
  return Number.isFinite(start) && start <= now;
}

type TimedListing = { startsAt?: string; endsAt?: string };

// A started listing with no stated end is never shown, so it goes last and cannot use up a row limit.
function startStateRank(row: TimedListing, now: number): number {
  if (!listingHasStarted(row, now)) return 0;
  return row.endsAt ? 1 : 2;
}

/** Upcoming listings first, then those on now, then started ones with no stated end. */
export function compareListingStartState(a: TimedListing, b: TimedListing, now: number): number {
  return startStateRank(a, now) - startStateRank(b, now);
}
