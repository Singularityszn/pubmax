import { isBeforeNightServiceEnd, londonNightServiceDate } from "@/lib/nightServiceDay";
import { londonDayKey } from "@/lib/londonHour";
import { ACTIVE_PLAN_POST_MS, NIGHT_MODE_COVERS_PRE_MS } from "@/lib/nightWindows";

export type VibesNight = {
  id: string;
  title: string;
  startsAt: string;
  status: "hosting" | "going" | "invited" | "maybe";
  host: string;
  venueId: string | null;
  venueName: string | null;
  venueClosure?: string;
  coverUrl: string | null;
  inviteToken: string | null;
  mates: string[];
  crewId?: string;
  invitationId?: string;
  destination?: "night" | "recap";
  nextStop?: { venueId: string; venueName: string };
};

const TIME = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "numeric", minute: "2-digit", hour12: true });
const DATE = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short" });
const WEEKDAY = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", weekday: "long" });
const SHORT_DATE = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", weekday: "short", day: "numeric", month: "short" });

export function vibesTime(at: string): string {
  return Number.isFinite(Date.parse(at)) ? TIME.format(new Date(at)) : "Time to be confirmed";
}

export function vibesDay(at: string, now: number): { label: string; weekday: string } {
  const date = new Date(at);
  if (!Number.isFinite(date.getTime())) return { label: "Coming up", weekday: "" };
  const serviceDate = londonNightServiceDate(date.getTime());
  const today = londonNightServiceDate(now).getTime();
  const day = serviceDate.getTime();
  const label = day === today ? "Tonight"
    : day === today + 86_400_000 ? "Tomorrow" : DATE.format(serviceDate);
  return { label, weekday: WEEKDAY.format(serviceDate) };
}

/** The day printed beside a card's own time. After midnight that is the next calendar date, not the night's. */
export function vibesCardDay(at: string, now: number): string {
  const { label } = vibesDay(at, now);
  const date = new Date(at);
  return label !== "Tonight" && Number.isFinite(date.getTime()) && isBeforeNightServiceEnd(date) ? SHORT_DATE.format(date) : label;
}

/** The words before a listing's time under one night. An event from an earlier night keeps its own first day. */
export function vibesListingDay(at: string, night: string, now: number): string {
  const start = Date.parse(at);
  if (Number.isFinite(start) && londonNightServiceDate(start).toISOString().slice(0, 10) < night) return `From ${SHORT_DATE.format(start)}`;
  return start <= now ? "On now" : vibesCardDay(at, now);
}

export function vibesWhen(at: string, now: number): string {
  const start = Date.parse(at);
  if (!Number.isFinite(start)) return "Time to be confirmed";
  const date = londonDayKey(start) === londonDayKey(now) ? "Today" : SHORT_DATE.format(start);
  return `${date}, ${vibesTime(at)}`;
}

export function vibesStartsIn(at: string, now: number): string | null {
  const hours = (Date.parse(at) - now) / 3_600_000;
  return hours > 0 && hours <= 12 ? hours < 1 ? `In ${Math.ceil(hours * 60)}m` : `In ${Math.ceil(hours)}h` : null;
}

/** Live from 1 hour before the start. Earlier, people still read, change and invite, so the card keeps those actions. */
export function liveVibesNight(night: VibesNight, now: number) {
  const start = Date.parse(night.startsAt);
  return night.destination === "night" && !night.crewId &&
    now >= start - NIGHT_MODE_COVERS_PRE_MS && now <= start + ACTIVE_PLAN_POST_MS;
}

/** Keep the full list in time order. Feature the live night that starts nearest to now, so one nobody ended gives way. */
export function nextVibesNight(nights: readonly VibesNight[], now: number) {
  const away = (night: VibesNight) => Math.abs(Date.parse(night.startsAt) - now);
  return nights.filter(night => liveVibesNight(night, now)).sort((a, b) => away(a) - away(b))[0]
    ?? nights.find(night => (night.status === "hosting" || night.status === "going") &&
      (Date.parse(night.startsAt) >= now || vibesDay(night.startsAt, now).label === "Tonight"))
    ?? nights[0];
}
