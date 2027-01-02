import { londonDayKey } from "@/lib/londonHour";
import { londonDateTimeInputToIso } from "@/lib/londonDateTimeInput";
import { parseSummonTime } from "@/lib/summonMates";

// A summon only names a wall time. Pin its date before showing it to the host.
export function summonPlanStart(time: string, now: Date): string | null {
  const clock = parseSummonTime(time);
  if (!clock) return null;
  const day = londonDayKey(now);
  const today = `${day}T${clock}`;
  if (londonDateTimeInputToIso(today, now)) return today;
  if (!londonDateTimeInputToIso(today)) return null;
  const tomorrow = new Date(day);
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  const next = `${tomorrow.toISOString().slice(0, 10)}T${clock}`;
  return londonDateTimeInputToIso(next, now) ? next : null;
}
