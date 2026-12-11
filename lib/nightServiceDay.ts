import { NIGHT_SERVICE_END_HOUR } from "@/lib/nightServiceHours";
import { londonWallParts } from "@/lib/londonWallTime";

export function isBeforeNightServiceEnd(at: Date): boolean {
  return londonWallParts(at).hour < NIGHT_SERVICE_END_HOUR;
}

export function londonNightServiceDate(at: number): Date {
  const date = new Date(at);
  const { year, month, day } = londonWallParts(date);
  return new Date(Date.UTC(year, month - 1, day - (isBeforeNightServiceEnd(date) ? 1 : 0), 12));
}
