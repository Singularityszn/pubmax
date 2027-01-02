import "server-only";

import type { Route } from "next";
import { getVenueDetail } from "@/lib/venueDetailIndex";
import { loadServedWhatsOnListingsWithFreshness } from "@/lib/whatsOnListings.server";
import { loadBaselineWhatsOn, loadWhatsOn } from "@/lib/whatsOnStore";
import { whatsOnRowCity } from "@/lib/whatsOnListingStore";
import { parseCityId } from "@/lib/cities";
import { eventIsInCity } from "@/lib/out/eventArea";
import { isValidIso, type WhatsOnRow } from "@/lib/whatsOn";
import { londonNightServiceDate } from "@/lib/nightServiceDay";
import { nightPlanHref, outDates, parseOutDate } from "@/lib/out/days";
import { isVibesListingForTonight } from "@/lib/vibesListingPresentation";
import { listingHasStarted } from "@/lib/listingTiming";
import { attachPintBefore, placeOutListings, type OutVenueMatchIndex } from "@/lib/out/venueMatch";
import { loadOutVenueMatchIndex } from "@/lib/out/venueMatch.server";
import { mapVenueListPriceEvidence } from "@/lib/mapVenueListPrice";
import { outRowSourceCredit } from "@/lib/out/attribution";
import { loadVenueZone, loadZonePintIndex } from "@/lib/zonePintIndex.server";
import { listingOccurrence } from "@/lib/listingRsvpSchema";
import { canAnswerListing } from "@/lib/listingRsvpStore";
import { loadTodayOutAnswer } from "@/lib/todayListings.server";
import { isPubListing, isTonightCheckedRow } from "@/lib/tonightOutListings";

/**
 * One occurrence, by the rules of the feed: the same city index, pub match and
 * check age. So every card opens, and it opens on the pub the card names.
 */
export async function loadVibesListing(
  listingId: string,
  occurrence: { at?: string; on?: string; night?: string },
  now = Date.now(),
) {
  const { at, on } = occurrence;
  if (at !== undefined && on !== undefined) return null;
  if (at ? !isValidIso(at) : on !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(on)) return null;
  const sameOccurrence = (candidate: WhatsOnRow) =>
    candidate.id === listingId && isTonightCheckedRow(candidate, now) && !candidate.id.startsWith("sport-fixture-tsdb-") && (at ? candidate.startsAt && Date.parse(candidate.startsAt) === Date.parse(at)
      : on ? !candidate.startsAt && candidate.startsDate === on
      // Only an approved event has a public link with no time in it.
      : candidate.publication === "approved");
  const held = (await loadServedWhatsOnListingsWithFreshness({
    bundled: loadBaselineWhatsOn(), now, listingId, city: "all",
  })).rows.find(sameOccurrence);
  const row = held ?? (await loadLiveRows(now)).find(sameOccurrence);
  const city = row && parseCityId(whatsOnRowCity(row));
  if (!row || !city) return null;
  const index = await loadOutVenueMatchIndex(city);
  const placed = index ? placeOutListings([row], index, () => !held).rows[0] : row;
  if (!placed || !isPubListing(placed, now) || !eventIsInCity(placed, city, index?.venueIds ?? new Set())) return null;
  const venue = placed.venueId ? await getVenueDetail(placed.venueId) : null;
  return presentVibesListing(placed, venue, index, now, occurrence.night);
}

/** Tonight in London also shows rows that only a live read holds, or holds a newer check of. */
async function loadLiveRows(now: number): Promise<WhatsOnRow[]> {
  const [whatsOn, out] = await Promise.all([loadWhatsOn({}, { now }), loadTodayOutAnswer(now)]);
  const off = new Set(out.body?.withdrawn);
  return [...(out.body?.events ?? []), ...whatsOn.rows.filter((row) => !off.has(row.sourceId ?? ""))];
}

export async function presentVibesListing(
  row: WhatsOnRow, venue: Awaited<ReturnType<typeof getVenueDetail>>, index: OutVenueMatchIndex | null, now: number, night?: string,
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
    ...nightLinks(row, now, night),
  };
}

/** Back to the city and the night the visitor chose, or the night it starts. A past night is left out. */
function nightLinks(row: WhatsOnRow, now: number, night?: string) {
  const starts = row.startsAt ? londonNightServiceDate(Date.parse(row.startsAt)).toISOString().slice(0, 10) : row.startsDate;
  const own = parseOutDate(starts, now);
  // The plain Tonight view already shows this evening's shows. An afternoon one needs its whole day.
  const plain = own === outDates(now)[0] && isVibesListingForTonight(row, now);
  const day = parseOutDate(night, now) ?? (plain ? null : own);
  // London is named too. A bare link opens the last place the visitor chose.
  const params = new URLSearchParams({ city: parseCityId(whatsOnRowCity(row)) ?? "london", ...(day ? { day } : {}) });
  return { vibesHref: `/tonight?${params}` as Route, planHref: nightPlanHref(day, now) };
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
