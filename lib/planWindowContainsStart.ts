import { londonDateTimeInputFromIso, PLAN_TIME_WINDOWS } from "@/lib/planIntake";

export function planWindowContainsStart(
  option: (typeof PLAN_TIME_WINDOWS)[number],
  exactStartIso: string,
): boolean {
  const clock = londonDateTimeInputFromIso(exactStartIso)?.slice(11);
  if (!clock) return false;
  return option.end === null
    ? clock >= option.start || clock < "04:00"
    : clock >= option.start && clock < option.end;
}
