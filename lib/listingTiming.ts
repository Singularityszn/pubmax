/** Whether an exact start has already arrived. Date-only listings stay unspecified. */
export function listingHasStarted(row: { startsAt?: string }, now: number): boolean {
  const start = Date.parse(row.startsAt ?? "");
  return Number.isFinite(start) && start <= now;
}

export function compareListingStartState(a: { startsAt?: string }, b: { startsAt?: string }, now: number): number {
  return Number(listingHasStarted(a, now)) - Number(listingHasStarted(b, now));
}
