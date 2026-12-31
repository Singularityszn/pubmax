import { LONDON_DAY_MS, londonDayKey } from "@/lib/londonHour";
import type { NightAreaSlug } from "@/lib/nightAreaSlugs";

export const AVAILABILITY_PATH = "/api/check-ins?scope=availability";
export const MAX_FREE_FRIENDS = 60;
export const FREE_WHEN = ["tonight", "friday", "weekend"] as const;
export type FreeWhen = (typeof FREE_WHEN)[number];

export type FreeDates = {
  days: string[];
  areaSlug: NightAreaSlug | null;
  revision: string;
};

type FreeFriend = { handle: string; avatarUrl?: string; free: FreeDates | null };
export type AvailabilityBoard = {
  status: "ready";
  viewer: string;
  today: string;
  mine: (FreeDates & { audience: string[] }) | null;
  friends: FreeFriend[];
};

export type AvailabilityChange = { handle: string; expected: string | null } & (
  | { action: "share"; when: FreeWhen; today: string; areaSlug: NightAreaSlug | null; audience: string[] }
  | { action: "withdraw" }
);

/** Use London calendar dates, including the remaining part of this Friday to Sunday. */
export function freeDays(when: FreeWhen, today = londonDayKey(Date.now())): string[] {
  if (when === "tonight") return [today];
  const day = new Date(today + "T00:00:00Z");
  const weekday = day.getUTCDay() || 7;
  const offset = 5 - weekday;
  const date = (days: number) => new Date(day.getTime() + days * LONDON_DAY_MS).toISOString().slice(0, 10);
  if (when === "friday") return [date((offset + 7) % 7)];
  return [offset, offset + 1, offset + 2].filter((days) => days >= 0).map(date);
}

const dayLabel = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });

export function freeDateLabel(day: string): string {
  return dayLabel.format(new Date(day + "T00:00:00Z"));
}

export type FreeMatch = { day: string; friends: FreeFriend[] };

/** Each friend must have chosen the other. A selection always refers to one shared date. */
export function freeMatches(board: AvailabilityBoard): FreeMatch[] {
  const { mine } = board;
  if (!mine) return [];
  return mine.days.filter(day => day >= board.today).flatMap(day => {
    const friends = board.friends.filter(friend => mine.audience.includes(friend.handle) && friend.free?.days.includes(day));
    return friends.length ? [{ day, friends }] : [];
  });
}

export type FriendInviteSource =
  | { kind: "free"; day: string; mine: string; theirs: string }
  | { kind: "out"; day: string; checkInId: string };

export type FriendInvite = { handle: string; source: FriendInviteSource };

export function freeInvites(board: AvailabilityBoard, day: string): FriendInvite[] {
  const mine = board.mine?.revision;
  if (!mine) return [];
  const match = freeMatches(board).find(option => option.day === day);
  return match?.friends.flatMap(({ handle, free }) =>
    free ? [{ handle, source: { kind: "free" as const, day, mine, theirs: free.revision } }] : []) ?? [];
}

export function stillFree({ handle, source }: FriendInvite, current: FriendInvite[]): boolean {
  return current.some(friend => {
    if (friend.handle !== handle || friend.source.day !== source.day) return false;
    if (source.kind === "out") return friend.source.kind === "out" && friend.source.checkInId === source.checkInId;
    return friend.source.kind === "free" && friend.source.mine === source.mine && friend.source.theirs === source.theirs;
  });
}
