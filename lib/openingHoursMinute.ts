// London opening and closing times take effect at their first occurrence.
// During the second 01:00 hour, every boundary through 01:59 has already passed.
export function openingHoursMinute(
  now: Date,
  minutes: number,
  formatter: Intl.DateTimeFormat,
  timeZone: string,
): number {
  if (timeZone !== "Europe/London" || minutes < 60 || minutes >= 120 || now.getUTCHours() !== 1) return minutes;
  return formatter.format(now.getTime() - 3_600_000) === formatter.format(now) ? 119 : minutes;
}
