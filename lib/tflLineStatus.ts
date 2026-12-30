import { londonWallParts } from "@/lib/londonWallTime";

// TfL reports "Service Closed" for a line with no service. Overnight that is the
// ordinary end of service. TfL also uses it for a closure that lasts days, so at
// any other hour it is a disruption. The window is narrow on purpose: the last
// trains are gone by 01:00, and TfL reports the new day's status before 05:30.
const OVERNIGHT_FROM_MINUTE = 1 * 60;
const OVERNIGHT_UNTIL_MINUTE = 5 * 60 + 30;

function isOvernight(at: Date | null): boolean {
  if (!at || Number.isNaN(at.getTime())) return false;
  const { hour, minute } = londonWallParts(at);
  const minuteOfDay = hour * 60 + minute;
  return minuteOfDay >= OVERNIGHT_FROM_MINUTE && minuteOfDay < OVERNIGHT_UNTIL_MINUTE;
}

export function isTflGoodService(description: string, severity?: number): boolean {
  return description.trim().toLowerCase() === "good service" && (severity === undefined || severity === 10);
}

/** `at` is the time TfL gave the status. With no readable time, "Service Closed" is a disruption. */
export function isTflLineDisruption(status: string | undefined, at: Date | null): boolean {
  const name = (status ?? "").trim().toLowerCase();
  if (name === "" || isTflGoodService(name)) return false;
  return name !== "service closed" || !isOvernight(at);
}
