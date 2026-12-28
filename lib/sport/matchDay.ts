import { londonClockInstant } from "@/lib/londonWallTime";

export type MatchFixture = {
  key: string;
  title: string;
  kickoff: string;
  source: { label: string; url: string };
};

export const londonMatchTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
});

/** The words a screening is published with. `screeningKickoff` reads them back. */
export const screeningStartsAt = (kickoff: number): string => `${londonMatchTime.format(kickoff)} London time`;

/** Kick-off of a published screening, from its own day and words. Null when they do not hold one. */
export function screeningKickoff(onDate: string, startsAt: string): number | null {
  const clock = /(\d{2}:\d{2}) London time$/.exec(startsAt)?.[1];
  return clock ? londonClockInstant(onDate, clock) : null;
}
