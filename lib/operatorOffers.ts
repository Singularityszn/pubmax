import { londonDayKey, LONDON_DAY_MS } from "@/lib/londonHour";
import { londonWallTimeToUtcMs } from "@/lib/londonWallTime";
import type { DealSchedule } from "@/lib/dealSchedule";

type OfferWindow = DealSchedule & {
  title?: string;
  terms?: string;
  source?: string;
  // A separate source can have its own review clock without refreshing the venue.
  checkedAt?: string;
};
// A seasonal deal can run alongside a pub's regular offer on the same night.
// dealId is authored data that tells apart deals sharing one interval at the same pub.
type TimedOffer = OfferWindow & { pintDeal?: boolean; fromDate?: string; throughDate?: string; dealId?: string };

type DayOffer = Pick<OfferWindow, "title" | "terms" | "source" | "checkedAt"> & {
  until?: string;
  // A source can label the offer as happy hour without giving full hours. Shared links use the original title.
  happyHour?: true;
};

export type PubOffer = {
  venueId: string;
  name: string;
  area: string;
  town: string;
  address: string;
  lat: number;
  lng: number;
  checkedAt: string;
  source: string;
  title: string;
  terms: string;
  windows: TimedOffer[];
  // Weekdays alone cannot establish a live offer or a calendar appointment.
  dayDeals?: (DayOffer & Pick<DealSchedule, "days">)[];
  // An explicit date replaces the weekly day list, even on a bank holiday.
  // It gives no evidence for a timed session or calendar appointment.
  dayExceptions?: Record<string, DayOffer[]>;
  // A dated entry replaces every regular session that day. Empty means closed or uncertain.
  exceptions?: Record<string, TimedOffer[]>;
  endDate?: string;
};
export type OfferSlot = {
  // The venue lists a pint deal for this window without a food purchase.
  pintDeal?: boolean;
  pub: PubOffer;
  date: string;
  start: string;
  end: string;
  startsAt: number;
  endsAt: number;
  title: string;
  terms: string;
  source: string;
  checkedAt?: string;
  dealId?: string;
};

// Lower-case slug of an authored id, safe for query strings and calendar UIDs.
function dealSlug(id?: string): string | undefined {
  const slug = id?.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return slug || undefined;
}

// The calendar already encodes the start time in its UID. Keep the existing
// end-time suffix for old calendars and links when the deal has no id.
export function offerEndKey(slot: OfferSlot): string {
  return slot.dealId ? slot.endsAt + "-" + slot.dealId : String(slot.endsAt);
}

export function offerSlotKey(slot: OfferSlot): string {
  return slot.startsAt + "-" + offerEndKey(slot);
}

export function offerDate(now: number, offset: number): string {
  const midnight = Date.parse(londonDayKey(now));
  return new Date(midnight + offset * LONDON_DAY_MS).toISOString().slice(0, 10);
}

export function offerInstant(date: string, time: string, extraDay = 0): number {
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  return londonWallTimeToUtcMs(year!, month!, day! + extraDay, hour!) + minute! * 60_000;
}

/** Discard a deal after 30 days without a new operator check. */
export function offerReviewEndsAt(checkedAt: number): number {
  return checkedAt + 30 * LONDON_DAY_MS;
}

function validUntil(pub: PubOffer, date: string, now: number, checkedAt = pub.checkedAt): number {
  const checked = Date.parse(checkedAt);
  const expires = offerReviewEndsAt(checked);
  if (!Number.isFinite(checked) || now < checked || now >= expires || (pub.endDate && date > pub.endDate)) return 0;
  return expires;
}

export function dayDealsForVisit(pub: PubOffer, date: string, now: number) {
  const dated = pub.dayExceptions?.[date];
  if (!dated && (!pub.dayDeals || pub.exceptions?.[date])) return [];
  if (date < londonDayKey(now)) return [];
  const day = new Date(date).getUTCDay();
  const deals = dated ?? pub.dayDeals?.filter((deal) => deal.days.includes(day)) ?? [];
  if (!deals.length) return [];
  const dayEnd = offerInstant(date, "00:00", 1);
  return deals.filter((deal) =>
    dayEnd <= validUntil(pub, date, now, deal.checkedAt)
    && (!deal.until || now < offerInstant(date, deal.until))
  ).map((deal) => ({
    pub, date, title: deal.title ?? pub.title, terms: deal.terms ?? pub.terms, source: deal.source ?? pub.source,
    ...(deal.checkedAt ? { checkedAt: deal.checkedAt } : {}),
    ...(deal.happyHour ? { happyHour: true } : {}),
  }));
}

// Titles are unique per pub, so date and literal title identify one day-only deal.
// Link encodes the query string, so the title needs no lossy slug.
export function dayDealKey(deal: { date: string; title: string }): string {
  return deal.date + ":" + deal.title;
}

// A bare date is an older link that selects every day-only deal on that date.
export function dayDealChosen(deal: { date: string; title: string }, chosen: string | null): boolean {
  return chosen === deal.date || chosen === dayDealKey(deal);
}

// Keep the chosen date when one special repeats on several days this week.
export function weeklyDeals(pub: PubOffer, dates: string[], now: number, chosen: string | null) {
  const deals = dates.flatMap((date) => dayDealsForVisit(pub, date, now));
  const day = chosen?.split(":", 1)[0];
  deals.sort((a, b) => Number(b.date === day) - Number(a.date === day));
  return deals.filter((deal, index) => deals.findIndex((row) => row.title === deal.title) === index);
}

export function offerSlots(pub: PubOffer, date: string, now: number): OfferSlot[] {
  const day = new Date(date).getUTCDay();
  const windows = pub.exceptions?.[date] ?? pub.windows.filter((slot) => slot.days.includes(day));
  return windows.flatMap((window) => {
    const expires = validUntil(pub, date, now, window.checkedAt);
    if (!expires) return [];
    if ((window.fromDate && date < window.fromDate) || (window.throughDate && date > window.throughDate)) return [];
    const { start } = window;
    // An overnight offer cannot extend into an excluded date or replace that day's own hours.
    const stopAtMidnight = window.end < start
      && (date === pub.endDate || date === window.throughDate || pub.exceptions?.[offerDate(Date.parse(date), 1)] !== undefined);
    const end = stopAtMidnight ? "00:00" : window.end;
    const startsAt = offerInstant(date, start);
    const endsAt = offerInstant(date, end, end < start ? 1 : 0);
    if (!(startsAt < endsAt && endsAt > now && endsAt <= expires)) return [];
    const dealId = dealSlug(window.dealId);
    return [{ pub, date, start, end, startsAt, endsAt, title: window.title ?? pub.title,
      terms: window.terms ?? pub.terms, source: window.source ?? pub.source,
      ...(window.pintDeal ? { pintDeal: true } : {}),
      ...(window.checkedAt ? { checkedAt: window.checkedAt } : {}), ...(dealId ? { dealId } : {}) }];
  });
}

// The visit date belongs to the customer. A session can start the night before.
export function slotsForVisit(pub: PubOffer, date: string, time: string, now: number): OfferSlot[] {
  const previous = offerDate(Date.parse(date), -1);
  const midnight = offerInstant(date, "00:00");
  const slots = [
    ...offerSlots(pub, previous, now).filter((slot) => slot.endsAt > midnight),
    ...offerSlots(pub, date, now),
  ];
  if (!time) return slots;
  const visit = offerInstant(date, time);
  if (visit < now - (now % 60_000)) return [];
  return slots.filter((slot) => slot.startsAt <= visit && visit < slot.endsAt);
}

export function offerDays(now: number): string[] {
  return Array.from({ length: 7 }, (_, offset) => offerDate(now, offset));
}

const dayFormat = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", weekday: "short", day: "numeric", month: "short" });
export function offerDayName(date: string, now: number): string {
  if (date === londonDayKey(now)) return "Today";
  if (date === offerDate(now, 1)) return "Tomorrow";
  return dayFormat.format(new Date(date));
}

// A Saturday visit just after midnight can belong to a Friday offer.
export function offerTimeLabel(slot: Pick<OfferSlot, "date" | "start" | "end" | "startsAt" | "endsAt">, now: number): string {
  const { start, end, startsAt, endsAt } = slot;
  if (end < start && end !== "00:00") {
    return dayFormat.format(startsAt) + " " + start + " to " + dayFormat.format(endsAt) + " " + end;
  }
  const prefix = startsAt <= now && now < endsAt ? "" : offerDayName(slot.date, now) + " · ";
  return prefix + start + "–" + (end === "00:00" ? "midnight" : end);
}
