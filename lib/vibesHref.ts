import type { Route } from "next";

export function vibesListingHref({ listingId, startsAt, startsDate }: {
  listingId: string;
  startsAt?: string;
  startsDate?: string;
}): Route | null {
  const path = `/tonight/listing/${encodeURIComponent(listingId)}`;
  if (startsAt) return `${path}?at=${encodeURIComponent(startsAt)}` as Route;
  if (startsDate) return `${path}?on=${encodeURIComponent(startsDate)}` as Route;
  return null;
}
