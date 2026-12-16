import type { PubComparisonResultVenue } from "@/lib/pubComparison";
import { cleanPollOptions, POLL_OPTION_MAX, type MessagePollWrite } from "@/lib/messagePoll";
import { PRODUCTION_SITE_ORIGIN } from "@/lib/siteUrlConfig.mjs";
import { londonDateTimeInputToIso } from "@/lib/planIntake";

export type PubChoice = Pick<PubComparisonResultVenue, "id" | "name" | "address" | "borough"> & { totalPence?: number | null };

export function meetingLabel(input: string) {
  if (!input) return "";
  const iso = londonDateTimeInputToIso(input);
  return iso ? new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London",
  }).format(new Date(iso)) + " UK time" : null;
}

export function comparisonMoney(pence: number): string {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(pence / 100);
}

export function pubReplySummary([onlyFirst, onlySecond, either, neither]: readonly [number, number, number, number]) {
  const count = onlyFirst + onlySecond + either + neither;
  if (!count) return null;
  const first = onlyFirst + either;
  const second = onlySecond + either;
  return { count, first, second, split: first < count && second < count };
}

/** Both rows belong to the same comparison response and therefore the same order. */
export function comparisonDetour(base: PubComparisonResultVenue, other: PubComparisonResultVenue): {
  savingPence: number; extraMinutes: number;
} | null {
  if (base.totalPence === null || other.totalPence === null
    || base.walk.status !== "routed" || other.walk.status !== "routed"
    || base.walk.method !== other.walk.method || base.walk.timing !== other.walk.timing
    || base.walk.minutes === null || other.walk.minutes === null) return null;
  return { savingPence: base.totalPence - other.totalPence, extraMinutes: other.walk.minutes - base.walk.minutes };
}

export function comparisonPubLabel(venue: Pick<PubComparisonResultVenue, "name" | "address" | "borough">): string {
  return [venue.name, venue.address || venue.borough].filter(Boolean).join(", ");
}

/** Public sharing excludes the person's order, meeting point and totals. */
export type StationDeadline = { by: string; minutes: Record<string, string> };

export function comparisonDepartureNote(
  venues: readonly PubChoice[],
  { by, minutes }: StationDeadline,
): string | null {
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(by) || venues.length === 0) return null;
  const deadline = Number(by.slice(0, 2)) * 60 + Number(by.slice(3));
  const lines = [`Back at the station by ${by} (UK time). Our timings:`];
  for (const [index, pub] of venues.entries()) {
    const value = minutes[pub.id] ?? "";
    if (!/^\d{1,4}$/.test(value) || Number(value) < 1 || Number(value) >= 1440) return null;
    const leave = deadline - Number(value);
    const clock = (leave + 1440) % 1440;
    const hours = String(Math.floor(clock / 60)).padStart(2, "0");
    const mins = String(clock % 60).padStart(2, "0");
    lines.push(`Leave pub ${index + 1} by ${hours}:${mins}${leave < 0 ? " the night before" : ""}.`);
  }
  return lines.join("\n");
}

export function comparisonShareText(
  venues: readonly PubChoice[],
  prompt: "links" | "either" = "links",
  when = "",
): string {
  const either = prompt === "either" && venues.length === 2;
  const choices = venues.map((venue, index) => {
    const note = !either && venue.totalPence === null ? " (Order incomplete)" : "";
    return `${index + 1}. ${comparisonPubLabel(venue)}${note}\n${PRODUCTION_SITE_ORIGIN}/pubs/${encodeURIComponent(venue.id)}#ledger`;
  });
  if (either) return [
    `Which pub works for you${when ? " on " + when : ""}? Reply 1 only, 2 only, either or neither. No need to say why.`,
    ...choices,
  ].join("\n\n");
  return ["Which pub works for us?", ...choices,
    "Compare your own order.", `${PRODUCTION_SITE_ORIGIN}/plan#compare-pubs`].join("\n\n");
}

export function comparisonPoll(venues: readonly PubChoice[], either = false, when = ""): MessagePollWrite | null {
  const pair = either && venues.length === 2;
  const choices = venues.map((venue, index) =>
    `${index + 1}${pair ? " only · " : ". "}${comparisonPubLabel(venue)}`.slice(0, POLL_OPTION_MAX));
  const options = cleanPollOptions(pair ? [...choices, "Either pub", "Neither pub"] : choices);
  const question = pair ? `Which pub works for you${when ? " on " + when : ""}?` : "Which pub works for us?";
  return options ? { question, options } : null;
}
