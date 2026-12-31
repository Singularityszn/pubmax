import "server-only";

import { getVenueDetail } from "@/lib/venueDetailIndex";
import { loadWhatsOn } from "@/lib/whatsOnStore";
import { isValidIso, type WhatsOnRow } from "@/lib/whatsOn";
import { listingHasStarted } from "@/lib/listingTiming";
import { londonNightServiceDate } from "@/lib/nightServiceDay";
import { attachPintBefore, type OutVenueMatchIndex } from "@/lib/out/venueMatch";
import { loadOutVenueMatchIndex } from "@/lib/out/venueMatch.server";
import { mapVenueListPriceEvidence } from "@/lib/mapVenueListPrice";
import { outRowSourceCredit } from "@/lib/out/attribution";
import { loadVenueZone, loadZonePintIndex } from "@/lib/zonePintIndex.server";
import { listingOccurrence } from "@/lib/listingRsvpSchema";
import { canAnswerListing } from "@/lib/listingRsvpStore";
import { loadTodayOutAnswer } from "@/lib/todayListings.server";
import { mergeTonightListingRows } from "@/lib/tonightOutListings";
import { listedMeeting } from "@/lib/publicVibesDates.server";

export async function loadVibesListing(
  listingId: string,
  occurrence: { at?: string; on?: string },
  now = Date.now(),
  current?: WhatsOnRow[] | null,
) {
  const { at, on } = occurrence;
  if (at !== undefined && on !== undefined) return null;
  if (at ? !isValidIso(at) : !on || !/^\d{4}-\d{2}-\d{2}$/.test(on)) return null;
  const index = await loadOutVenueMatchIndex("london");
  const answer = await loadWhatsOn(index ? { venueMatchIndex: index } : {}, { now });
  const sameOccurrence = (candidate: WhatsOnRow) =>
    candidate.id === listingId && (at
      ? Boolean(candidate.startsAt && Date.parse(candidate.startsAt) === Date.parse(at))
      : !candidate.startsAt && candidate.startsDate === on);
  const row = answer.rows.find(sameOccurrence) ?? await loadVibesOutRows(at ?? `${on}T12:00:00Z`, now).then((rows) => rows.find(sameOccurrence));
  if (!row || row.publication !== undefined) return null;
  const venue = row.venueId ? await getVenueDetail(row.venueId) : null;
  // A feed may be cached for a minute. The fresh listing read wins if the event has changed.
  const latest = current?.[0];
  const unchanged = current?.length === 1 && latest && sameOccurrence(latest) && latest.publication === undefined
    && latest.kind === row.kind && latest.venueId === row.venueId && latest.endsAt === row.endsAt
    && latest.title === row.title && latest.confidence === row.confidence;
  return presentVibesListing(row, venue, index, now, answer.readStatus === "ready" && unchanged);
}

export async function presentVibesListing(
  row: WhatsOnRow, venue: Awaited<ReturnType<typeof getVenueDetail>>, index: OutVenueMatchIndex | null, now: number,
  canPlan = false,
) {
  let price = venue ? mapVenueListPriceEvidence(venue, null, null, null)?.priceGbp ?? null : null;
  if (venue && price === null) {
    const [zone, zoneIndex] = await Promise.all([loadVenueZone(venue.id), loadZonePintIndex()]);
    price = mapVenueListPriceEvidence({ ...venue, zone: zone ?? undefined }, null, null, zoneIndex)?.priceGbp ?? null;
  }
  const paired = index ? attachPintBefore([row], index.pricedPubs)[0] : row;
  const credit = outRowSourceCredit(row.source);
  const rsvpOccurrence = listingOccurrence(row);
  return {
    row,
    meeting: canPlan ? await listedMeeting(row, venue, index, now) : null,
    occurrence: rsvpOccurrence && await canAnswerListing(rsvpOccurrence) ? rsvpOccurrence : null,
    venue: venue ? {
      id: venue.id, name: venue.name, address: venue.address, imageUrl: venue.imageUrl,
      lat: venue.latitude, lng: venue.longitude,
      price,
    } : null,
    pintBefore: !row.startsAt || listingHasStarted(row, now) ? null : paired?.pintBefore ?? null,
    renderedAt: now,
    source: credit,
    dateLine: listingDateLine(row),
  };
}

async function loadVibesOutRows(occurrence: string, now: number): Promise<WhatsOnRow[]> {
  const at = Date.parse(occurrence);
  if (!Number.isFinite(at)) return [];
  const daysAhead = (londonNightServiceDate(at).getTime() - londonNightServiceDate(now).getTime()) / 86_400_000;
  // A run that began on an earlier day and is still on is in tonight's feed.
  const out = await loadTodayOutAnswer(now, daysAhead <= 0 ? "today" : daysAhead === 1 ? "tomorrow" : "weekend");
  return mergeTonightListingRows([], out.body?.events ?? [], now, "empty");
}

const DAY = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London", weekday: "short", day: "numeric", month: "short",
});
const TIME = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London", hour: "numeric", minute: "2-digit", hour12: true,
});

function listingDateLine(row: WhatsOnRow): string {
  if (!row.startsAt) {
    const day = DAY.format(new Date(`${row.startsDate}T12:00:00Z`));
    return row.timeEvidence ? `${day} · ${row.timeEvidence}` : day;
  }
  const start = new Date(row.startsAt);
  let line = `${DAY.format(start)} · ${TIME.format(start)}`;
  if (row.endsAt) {
    const end = new Date(row.endsAt);
    const day = DAY.format(start) === DAY.format(end) ? "" : `${DAY.format(end)} · `;
    line += ` to ${day}${TIME.format(end)}`;
  }
  return line;
}
