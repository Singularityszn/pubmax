import "server-only";

import { pintShareFrom, type PintShare } from "@/lib/pintShare";
import { readPublishedPubPrice } from "@/lib/publishedPubPrice.server";
import { isVenueDetailId, lookupVenueDetail } from "@/lib/venueDetailIndex";
import { venueAreaLabel } from "@/lib/venueDisplay";
import { venuePintShare } from "@/lib/venuePintShare";
import type { Venue } from "@/lib/venues";

// Keep the exact pint offered by the sheet or Nearby. A city pub can have
// only a published menu listing, with no entry in the older price dataset.
export async function pubPagePintShare(
  venue: Venue,
  record?: Awaited<ReturnType<typeof readPublishedPubPrice>>,
): Promise<PintShare | null> {
  const existing = venuePintShare(venue);
  if (existing) return existing;
  const { priceVenue, publishedPrice } = record ?? await readPublishedPubPrice(venue);
  const { publishedLane, publishedPint } = publishedPrice;
  if (priceVenue.id !== venue.id || publishedLane?.lane !== "listed" || !publishedPint) return null;
  return pintShareFrom({
    venueId: venue.id,
    name: venue.name,
    area: venueAreaLabel(venue),
    priceGbp: publishedPint.priceGbp,
    publisher: publishedPint.publisher?.label,
    observedAt: publishedPint.observedOn,
  });
}

export type ResolvedPintShare = {
  /** The pub, when the id names one. */
  venue: { id: string; name: string; area: string } | null;
  /** Its listed pint with source and day, or null when the record lacks any of them. */
  share: PintShare | null;
};

const NOTHING: ResolvedPintShare = { venue: null, share: null };

/** Never throws: an unknown id, a retired pub and a failed read all answer nothing. */
export async function resolvePintShare(venueId: string): Promise<ResolvedPintShare> {
  const id = venueId.trim();
  if (!id || !isVenueDetailId(id)) return NOTHING;
  try {
    const read = await lookupVenueDetail(id);
    if (read.status !== "found") return NOTHING;
    const { venue } = read;
    const area = venueAreaLabel(venue);
    const share = await pubPagePintShare(venue).catch(() => null);
    return { venue: { id: venue.id, name: venue.name, area }, share };
  } catch {
    return NOTHING;
  }
}
