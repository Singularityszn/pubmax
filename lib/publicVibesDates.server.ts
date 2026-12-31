import "server-only";

import { cache } from "react";
import { evaluateOpenState } from "@/lib/busyness";
import { listingOccurrence } from "@/lib/listingRsvpSchema";
import { hasRecordedHarvestPermission, isPublicHttpUrl } from "@/lib/harvest/sourcePolicy";
import { outCardSource, outRowSourceCredit } from "@/lib/out/attribution";
import { haversineKm } from "@/lib/haversine";
import { legMinutes } from "@/lib/walkMinutes";
import { isOutVenueId, OUT_PINT_BEFORE_MAX_WALK_MINUTES } from "@/lib/out/venueMatch";
import { loadOutVenueMatchIndex } from "@/lib/out/venueMatch.server";
import { londonDateTimeInputFromIso, londonDateTimeInputToIso } from "@/lib/planIntake";
import { PRODUCTION_SITE_ORIGIN } from "@/lib/siteUrlConfig.mjs";
import { isVibesListingId, VIBES_LISTING_PREFIX, isVibesListingTime } from "@/lib/vibesHref";
import { getVenueDetail } from "@/lib/venueDetailIndex";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";
import { isValidWhatsOnRow, type WhatsOnRow } from "@/lib/whatsOn";
import { loadServedWhatsOnListingsWithFreshness } from "@/lib/whatsOnListings.server";
import { whatsOnListingStore } from "@/lib/whatsOnListingStore";
import { loadBaselineWhatsOn } from "@/lib/whatsOnStore";

function importUrl(row: WhatsOnRow) {
  const href = outRowSourceCredit(row.source).href;
  if (!href || !isPublicHttpUrl(href)) return null;
  const link = new URL(href);
  if (link.protocol !== "https:" || link.port || link.search || link.hash) return null;
  const ticket = outCardSource(row.source.label) === "ticketmaster" &&
    /^(?:www\.)?(?:ticketmaster\.(?:co\.uk|com)|universe\.com)$/.test(link.hostname);
  return ticket || hasRecordedHarvestPermission(href) ? link.href : null;
}

function timedOccurrence(row: WhatsOnRow, now: number) {
  const occurrence = listingOccurrence(row);
  if (row.confidence === "derived" || !occurrence?.startsAt ||
    !isValidWhatsOnRow(row, now) || !isPublicHttpUrl(row.source.url) ||
    !isVibesListingId(row.id) || row.id.startsWith("sport-fixture-tsdb-")) return null;
  const start = Date.parse(occurrence.startsAt);
  const wall = londonDateTimeInputFromIso(occurrence.startsAt);
  if (start <= now || !wall || Date.parse(londonDateTimeInputToIso(wall) ?? "") !== start) return null;
  if (row.endsAt && (Date.parse(row.endsAt) <= start || !isVibesListingTime(row.endsAt))) return null;
  return { startsAt: occurrence.startsAt, venueId: occurrence.venueId };
}

type Venue = Awaited<ReturnType<typeof getVenueDetail>>;
type Index = Awaited<ReturnType<typeof loadOutVenueMatchIndex>>;

function meetingDate(row: WhatsOnRow, occurrence: NonNullable<ReturnType<typeof timedOccurrence>>, venue: Venue, index: Index) {
  if (!index || !isOutVenueId(index, occurrence.venueId) || isVerifiedClosedVenue(occurrence.venueId)) return null;
  if (!venue || venue.id !== occurrence.venueId || !isPublicRankablePub(venue) ||
    evaluateOpenState({ now: new Date(occurrence.startsAt), openingHours: venue.openingHours }) === false) return null;
  const event = {
    id: row.id, title: row.title, startsAt: occurrence.startsAt, endsAt: row.endsAt,
    venue: { id: venue.id, name: venue.name, address: venue.address },
  };
  return { event, venue, row, index };
}

// A first-party listing can supply a meeting time without earning a public, importable event page.
export async function listedMeeting(row: WhatsOnRow, venue: Venue, index: Index, now: number) {
  const occurrence = row.publication === undefined && timedOccurrence(row, now);
  const date = occurrence && meetingDate(row, occurrence, venue, index);
  return date ? { event: date.event, pubs: await meetingPubs(date) } : null;
}

async function approvedDate(row: WhatsOnRow, now: number) {
  if (row.publication !== "approved" || row.confidence !== "confirmed") return null;
  const occurrence = timedOccurrence(row, now);
  if (!occurrence) return null;
  const index = await loadOutVenueMatchIndex("london");
  if (!index || !isOutVenueId(index, occurrence.venueId)) return null;
  const date = meetingDate(row, occurrence, await getVenueDetail(occurrence.venueId), index);
  return date && { ...date, event: {
    ...date.event, url: PRODUCTION_SITE_ORIGIN + VIBES_LISTING_PREFIX + row.id, sourceUrl: importUrl(row),
  } };
}

export type PublicVibesDate = NonNullable<Awaited<ReturnType<typeof approvedDate>>>["event"];

async function readDates(now: number, listingId?: string) {
  const result = await loadServedWhatsOnListingsWithFreshness({ bundled: loadBaselineWhatsOn(), store: whatsOnListingStore(), listingId, now });
  const rows = result.readStatus === "ready" ? result.rows : [];
  const seen = new Set<string>();
  const duplicate = new Set<string>();
  for (const { id } of rows) {
    if (seen.has(id)) duplicate.add(id);
    seen.add(id);
  }
  const dates = await Promise.all(rows.filter(row => row.publication === "approved" && !duplicate.has(row.id))
    .map(row => approvedDate(row, now)));
  return { dates: dates.filter(date => date !== null), publication: result.publication,
    current: result.readStatus === "ready" ? rows : null };
}

export async function publicVibesDates(now = Date.now()) {
  const { dates } = await readDates(now);
  return dates.map(({ event }) => event).sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
}

// The page and metadata must agree even if the event starts during this request.
export const readVibesDate = cache(async (id: string) => {
  const now = Date.now();
  const { dates, publication, current } = await readDates(now, id);
  return { date: dates[0], publication, current, now };
});

export async function meetingPubs({ venue, index }: NonNullable<ReturnType<typeof meetingDate>>) {
  const nearby = index.pricedPubs.filter(pub => pub.venueId !== venue.id)
    .map(pub => ({ id: pub.venueId, distance: haversineKm([venue.longitude, venue.latitude], [pub.lng, pub.lat]) }))
    .filter(pub => Number.isFinite(pub.distance) && legMinutes(pub.distance) <= OUT_PINT_BEFORE_MAX_WALK_MINUTES && !isVerifiedClosedVenue(pub.id))
    .sort((a, b) => a.distance - b.distance).slice(0, 5);
  const pubs = await Promise.all(nearby.map(async ({ id, distance }) => {
    const pub = await getVenueDetail(id);
    return pub && pub.id === id && isPublicRankablePub(pub)
      ? { id, name: pub.name, walkMinutes: Math.max(1, legMinutes(distance)), openingHours: pub.openingHours } : null;
  }));
  return pubs.filter(pub => pub !== null);
}
