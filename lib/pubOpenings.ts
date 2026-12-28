import { offerDays, offerInstant } from "@/lib/operatorOffers";

type Submission = { space?: unknown; seats?: unknown; onDate?: unknown; time?: unknown; fee?: unknown };
type Notice = { kind: string; onDate: string | null; title: string | null; body: string | null; publishedAt: string };

export const OPENING_PREFIX = "Reported available at ";
const WINDOW = 30 * 60_000;
const timePattern = /^(?:0[8-9]|1\d|2[0-3]):[0-5]\d$/;
const stamp = (now: number) => new Date(now).toISOString().slice(0, 16).replace("T", " ");

export function openingPayload(input: Submission, now: number) {
  const { space, onDate, time, seats, fee } = input;
  if (space !== "table" && space !== "room") return null;
  if (typeof onDate !== "string" || !offerDays(now).includes(onDate)
      || typeof time !== "string" || !timePattern.test(time) || offerInstant(onDate, time) <= now
      || typeof seats !== "string" || !/^[1-9]\d{0,2}$/.test(seats)) return null;
  const room = space === "room";
  if (room && (typeof fee !== "string" || !/^(?:0|[1-9]\d{0,4})(?:\.\d{1,2})?$/.test(fee))) return null;
  const hire = room ? ` Room hire £${Number(fee).toFixed(2)}.` : "";
  return {
    title: `${room ? "Private room for up to" : "Table for"} ${seats} at ${time}`,
    body: `${OPENING_PREFIX}${stamp(now)} UTC.${hire} Check availability and terms with the pub before travelling.`,
    onDate, oneDay: true,
  };
}

/** Only recognise the complete, reviewed template. A moderator accepting it later cannot restart the clock. */
export function publishedOpening(fact: Notice, now: number) {
  if (fact.kind !== "offer" || !fact.onDate) return null;
  const title = fact.title?.match(/^(Private room for up to|Table for) (\d+) at (\d\d:\d\d)$/);
  const body = fact.body?.match(/^Reported available at (\d{4}-\d\d-\d\d \d\d:\d\d) UTC\.(?: Room hire £(\d+\.\d\d)\.)?/);
  if (!title || !body) return null;
  const submitted = Date.parse(body[1]!.replace(" ", "T") + ":00Z");
  const published = Date.parse(fact.publishedAt);
  if (!Number.isFinite(submitted) || !Number.isFinite(published) || submitted > published || published > now || now >= submitted + WINDOW) return null;
  const space = title[1] === "Table for" ? "table" : "room";
  const time = title[3]!;
  const check = openingPayload({ space, seats: title[2], time, fee: body[2], onDate: fact.onDate }, submitted);
  const startsAt = offerInstant(fact.onDate, time);
  if (!check || check.title !== fact.title || check.body !== fact.body || !Number.isFinite(startsAt) || startsAt <= now) return null;
  return { space, seats: Number(title[2]), time, fee: body[2] ? Math.round(Number(body[2]) * 100) : null,
    submitted, expiresAt: Math.min(startsAt, submitted + WINDOW) };
}

export type PubOpening = NonNullable<ReturnType<typeof publishedOpening>> & {
  venueId: string; name: string; town: string; area: string; lat: number; lng: number; href: string; direct: boolean;
};
