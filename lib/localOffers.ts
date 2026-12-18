import type { DealPrice } from "@/lib/dealPrice";
import { LONDON_DAY_MS } from "@/lib/londonHour";
import { offerDate, offerInstant } from "@/lib/operatorOffers";

export type LocalOffer = Omit<DealPrice, "id"> & { name: string; lat: number; lng: number };

export function localSlots(report: LocalOffer, date: string, time: string, now: number) {
  const { schedule, endDate, reportedAt } = report;
  const reported = Date.parse(reportedAt);
  const expires = reported + 30 * LONDON_DAY_MS;
  if (!Number.isFinite(reported) || now < reported || (endDate && endDate < date)) return [];
  const { days, start, end } = schedule;
  const visit = time ? offerInstant(date, time) : null;
  if (visit !== null && visit < now - now % 60_000) return [];
  const previous = offerDate(Date.parse(date), -1);
  return [previous, date].flatMap((day) => {
    if (!days.includes(new Date(day).getUTCDay())) return [];
    const startsAt = offerInstant(day, start);
    // The last valid UK date ends at midnight, even if the usual session runs later.
    const finish = day === endDate && end < start ? "00:00" : end;
    const endsAt = offerInstant(day, finish, finish < start ? 1 : 0);
    if (endsAt <= startsAt || endsAt <= now || endsAt > expires || endsAt <= offerInstant(date, "00:00")) return [];
    if (visit !== null && (visit < startsAt || visit >= endsAt)) return [];
    return [{ report, date: day, start, end: finish, startsAt, endsAt }];
  });
}
