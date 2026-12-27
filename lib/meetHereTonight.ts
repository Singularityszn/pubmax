// "Meet here tonight": one pub, tonight, as one private Plan. Pure: the time, and what the listed hours say about it.

import { localClock, openStateAtClock, type WeeklyOpeningHours } from "@/lib/busyness";
import { defaultLondonStartInput, londonDateTimeInputToIso, tonightLondonStartInput } from "@/lib/planIntake";

/** Tonight's first pint as the planner sets it: its Tonight shortcut late on, its default start before that. */
export function meetHereStartIso(now: Date): string | null {
  return londonDateTimeInputToIso(tonightLondonStartInput(now) ?? defaultLondonStartInput(now), now);
}

/** True only when the listed hours say the pub is shut at that time. Missing hours never refuse a night. */
export function listedShutAt(startIso: string, hours: WeeklyOpeningHours | undefined): boolean {
  return openStateAtClock(localClock(new Date(startIso), "Europe/London"), hours) === false;
}
