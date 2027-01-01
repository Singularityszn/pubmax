import { isPlanActiveNow } from "@/lib/activePlan";
import { londonNightServiceDate } from "@/lib/nightServiceDay";
import { londonDayKey } from "@/lib/londonHour";
import { NIGHT_MODE_COVERS_PRE_MS } from "@/lib/nightWindows";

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
  return night.destination === "night" && !night.crewId &&
    now >= Date.parse(night.startsAt) - NIGHT_MODE_COVERS_PRE_MS &&
    isPlanActiveNow({ id: night.id, startTime: night.startsAt, stopIndex: 0 }, now);
}

/** Keep the full list in time order. Feature the live night that starts nearest to now, so one nobody ended gives way. */
export function nextVibesNight(nights: readonly VibesNight[], now: number) {
  const away = (night: VibesNight) => Math.abs(Date.parse(night.startsAt) - now);
  return nights.filter(night => liveVibesNight(night, now)).sort((a, b) => away(a) - away(b))[0]
    ?? nights.find(night => (night.status === "hosting" || night.status === "going") &&
      (Date.parse(night.startsAt) >= now || vibesDay(night.startsAt, now).label === "Tonight"))
    ?? nights[0];
}
