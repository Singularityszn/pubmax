import { isBeforeNightServiceEnd, londonNightServiceDate } from "@/lib/nightServiceDay";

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

export function vibesWhen(at: string, now: number): string {
  if (!Number.isFinite(Date.parse(at))) return "Time to be confirmed";
  const date = londonNightServiceDate(Date.parse(at)).getTime() === londonNightServiceDate(now).getTime() ? "Today" : SHORT_DATE.format(new Date(at));
  return `${date}, ${vibesTime(at)}`;
}

export function vibesStartsIn(at: string, now: number): string | null {
  const hours = (Date.parse(at) - now) / 3_600_000;
  return hours > 0 && hours <= 12 ? hours < 1 ? `In ${Math.ceil(hours * 60)}m` : `In ${Math.ceil(hours)}h` : null;
}
