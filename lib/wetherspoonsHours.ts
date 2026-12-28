import { DAY_MS } from "@/lib/dayMs";
import type { WetherspoonsPub } from "@/lib/wetherspoonsDirectory";

type Session = { startsAt: string; endsAt: string };
export type DatedHours = ReadonlyMap<number, readonly Session[] | null>;

export function datedHoursForPub(pub: WetherspoonsPub): DatedHours | undefined {
  const days = new Map<number, Session[] | null>();
  for (const group of pub.holidayOpeningTimes ?? []) {
    for (const row of group.holiday_details ?? []) {
      const date = /^(\d{4})(\d{2})(\d{2})$/.exec(row.date);
      if (!date) continue;
      const iso = `${date[1]}-${date[2]}-${date[3]}`;
      const timestamp = Date.parse(iso);
      if (!Number.isFinite(timestamp) || !new Date(timestamp).toISOString().startsWith(iso)) continue;
      const day = timestamp / DAY_MS;
      const startsAt = row.opening_time?.trim();
      const endsAt = row.closing_time?.trim();
      // The pub page prints a dash for missing times. It does not confirm closure.
      if (!startsAt || !endsAt) {
        if (!days.has(day)) days.set(day, null);
        continue;
      }
      const sessions = days.get(day) ?? [];
      if (!sessions.some((s) => s.startsAt === startsAt && s.endsAt === endsAt)) {
        sessions.push({ startsAt, endsAt });
      }
      days.set(day, sessions);
    }
  }
  return days.size ? days : undefined;
}

export function hoursOnDay(
  weekly: readonly (Session & { weekday: string })[],
  dated: DatedHours | undefined,
  localDay: number,
  weekday: string,
): readonly Session[] | null {
  const override = dated?.get(localDay);
  return override === undefined ? weekly.filter((range) => range.weekday === weekday) : override;
}
