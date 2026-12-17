import { londonDateTimeInputToIso } from "@/lib/planIntake";

const meetingDate = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London",
});

/** A shared wall time must mean the same future instant for every guest. */
export function ukMeetingTime(input: string, now = Date.now()): string | null {
  const iso = londonDateTimeInputToIso(input);
  if (!iso || Date.parse(iso) <= now) return null;
  if (londonDateTimeInputToIso(input, new Date(iso))) return null;
  return meetingDate.format(new Date(iso)) + " UK time";
}
