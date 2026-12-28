import { expect, it } from "vitest";
import { aroundEvent, calendarExport, editHostDate, hostDate, hostDates, importOccurrence, weeklyDates } from "@/lib/hostCalendar";

const details = {
  id: "coffee-27", host: "alder", title: "Sunday coffee", meetingPoint: "South gate",
  start: "2027-03-21T19:00", finish: "2027-03-21T20:00", format: "coffee", visibility: "public",
  access: "Step-free entrance", cost: "Pay the café directly",
} as const;
const event = hostDate(details)!;
const now = new Date("2027-03-19T20:00:00Z");

it("keeps a standalone outing and a later pub on one occurrence", () => {
  expect(event.stops).toEqual([]);
  expect(editHostDate(event, { stops: ["venue-a"] })).toMatchObject({ id: event.id, revision: 1, stops: ["venue-a"] });
  expect(hostDate({ ...details, finish: details.start })).toBeNull();
  expect(hostDate({ ...details, format: "walk", start: "2027-03-28T01:30" })).toBeNull();
});

it("creates distinct weekly dates across the spring clock change and retains local time", () => {
  const [a, b] = weeklyDates(event, 2);
  expect(a?.id).not.toEqual(b?.id);
  expect(a?.start).toBe("2027-03-21T19:00:00.000Z");
  expect(b?.start).toBe("2027-03-28T18:00:00.000Z");
  expect(b?.finish).toBe("2027-03-28T19:00:00.000Z");
  expect(weeklyDates(event, 10000)).toEqual([]);
});

it("publishes only this host's dates and keeps a stable calendar UID after changes", () => {
  const moved = editHostDate(event, { start: "2027-03-22T19:00", finish: "2027-03-22T20:00" })!;
  const hidden = editHostDate(moved, { visibility: "private" })!;
  const cancelled = editHostDate(moved, { cancelled: true })!;
  expect(hostDates([hidden, cancelled, event], details.host, now).upcoming).toEqual([]);
  expect(hostDates([event], "other", now).upcoming).toEqual([]);
  expect(hostDates([event], details.host, now).upcoming).toEqual([event]);
  expect(calendarExport([event], details.host, now, false)).toBeNull();
  const feed = calendarExport([event, moved, cancelled], details.host, now, true)!;
  expect(feed.match(/BEGIN:VEVENT/g)).toHaveLength(1);
  expect(feed).toContain("UID:coffee-27@pubmaxxing.com");
  expect(feed).toContain("SEQUENCE:2");
  expect(feed).toContain("STATUS:CANCELLED");
  expect(calendarExport([event, hidden], details.host, now, true)).not.toContain("Sunday coffee");
});

it("imports the chosen occurrence only after confirmation", () => {
  const one = { listingId: "quiz", venueId: "venue-a", startsAt: event.start };
  const two = { ...one, startsAt: "2027-03-28T18:00:00Z" };
  const source = [{ ...one, title: "Quiz" }, { ...two, title: "Retimed quiz" }];
  expect(importOccurrence(two, source, false)).toBeNull();
  expect(importOccurrence(two, source, true)).toEqual({ title: "Retimed quiz", venueId: "venue-a", startTime: two.startsAt });
  expect(importOccurrence({ ...two, startsAt: undefined, startsDate: "2027-03-28" }, source, true)).toBeNull();
});

it("uses the arrival date after midnight and never guesses a finish", () => {
  const late = hostDate({ ...details, finish: "2027-03-21T23:50" })!;
  const closed = (t: Date) => t.getUTCDate() === 21;
  expect(aroundEvent(late, 12, closed).after).toBeNull();
  expect(aroundEvent(late, 12, () => true).after?.toISOString()).toBe("2027-03-22T00:02:00.000Z");
  expect(aroundEvent(late, 12, () => "unknown").before).toBeNull();
  expect(aroundEvent({ ...late, finish: null }, 12, () => true).after).toBeNull();
});
