import { describe, it, expect, vi } from "vitest";
import {
  isValidWhatsOnRow,
  londonServiceDayBounds,
  isOnTonight,
  filterTonight,
  isPastDated,
  filterNotPast,
  matchVenueId,
  type WhatsOnRow,
} from "@/lib/whatsOn";
import { mapThingsToDoToRows, THINGS_TO_DO_KIND_MAP } from "@/lib/whatsOnCitymcp";
import type { ThingsToDoResult, ThingsToDoOpportunity } from "@/lib/citymcp/client";
import { laneTimeLabel, listingUrgency } from "@/lib/whatsOnBadges";

const NOW = Date.parse("2026-07-11T20:00:00.000Z");

function makeRow(overrides: Partial<WhatsOnRow> = {}): WhatsOnRow {
  return {
    id: "quiz-1",
    placeName: "The Test Arms",
    kind: "quiz",
    startsAt: "2026-07-11T19:30:00+01:00",
    title: "Pub quiz — Fridays 7:30pm",
    source: { label: "Question One", url: "https://questionone.com/venues/test-arms/" },
    observedAt: "2026-07-11T18:00:00.000Z",
    confidence: "listed",
    ...overrides,
  };
}

describe("isValidWhatsOnRow", () => {
  it("requires provenance ({label, absolute-http url}); no licence field needed", () => {
    expect(isValidWhatsOnRow({ ...makeRow(), source: null }, NOW)).toBe(false);
    expect(isValidWhatsOnRow(makeRow({ source: { label: "", url: "https://x.com" } }), NOW)).toBe(false);
    expect(isValidWhatsOnRow(makeRow({ source: { label: "X", url: "not-a-url" } }), NOW)).toBe(false);
    expect(isValidWhatsOnRow(makeRow({ source: { label: "X", url: "ftp://x.com" } }), NOW)).toBe(false);
    expect(isValidWhatsOnRow(makeRow({ source: { label: "X", url: "https://x.com" } }), NOW)).toBe(true);
  });

  it("rejects a missing/invalid/future observedAt", () => {
    expect(isValidWhatsOnRow(makeRow({ observedAt: "" }), NOW)).toBe(false);
    expect(isValidWhatsOnRow(makeRow({ observedAt: "yesterday" }), NOW)).toBe(false);
    expect(isValidWhatsOnRow(makeRow({ observedAt: "2026-07-11T20:00:01.000Z" }), NOW)).toBe(false);
  });
});

describe("London tonight windowing (04:00 service-day rollback)", () => {
  it("computes a [16:00, next-04:00) evening window in BST", () => {
    const { start, end } = londonServiceDayBounds(Date.parse("2026-07-11T20:00:00.000Z"));
    // BST (+01:00): 16:00 London = 15:00Z; next 04:00 London = 03:00Z next day.
    expect(start).toBe("2026-07-11T15:00:00.000Z");
    expect(end).toBe("2026-07-12T03:00:00.000Z");
  });

  it("changes service day exactly at 04:00 London", () => {
    const before = londonServiceDayBounds(Date.parse("2026-07-12T02:59:59.000Z"));
    expect(before.start).toBe("2026-07-11T15:00:00.000Z");
    const boundary = londonServiceDayBounds(Date.parse("2026-07-12T03:00:00.000Z"));
    expect(boundary.start).toBe("2026-07-12T15:00:00.000Z");
  });

  // Regression (#397): an all-day row whose clock start is before the 16:00
  // window open but whose endsAt runs into the evening (the Wetherspoon food
  // deals, 11:30 -> 23:00) must count as "on tonight". Start-containment used to
  // drop all 384 of them on every night; interval-overlap keeps them.
  it("includes an all-day deal that starts before 16:00 but runs into the evening", () => {
    const now = Date.parse("2026-07-11T21:45:00.000Z"); // 22:45 London (BST)
    const allDayDeal = makeRow({
      id: "deal-allday",
      kind: "deal",
      startsAt: "2026-07-11T11:30:00+01:00",
      endsAt: "2026-07-11T23:00:00+01:00",
    });
    expect(isOnTonight(allDayDeal, now)).toBe(true);
  });

  // The overlap change must NOT widen point rows (no endsAt): a lunchtime-only
  // occurrence still ends before the window opens and stays excluded.
  it("still excludes a daytime row that has finished before the window opens", () => {
    const now = Date.parse("2026-07-11T21:45:00.000Z");
    const lunchtimeOnly = makeRow({
      id: "deal-lunch",
      kind: "deal",
      startsAt: "2026-07-11T11:30:00+01:00",
      endsAt: "2026-07-11T14:00:00+01:00",
    });
    const pointBeforeWindow = makeRow({ id: "point-before", startsAt: "2026-07-11T12:00:00+01:00" });
    expect(isOnTonight(lunchtimeOnly, now)).toBe(false);
    expect(isOnTonight(pointBeforeWindow, now)).toBe(false);
  });

  // The window depends only on `now`, so reading the London clock is a cost per
  // FILTER and never a cost per row. It used to be per row, and each reading
  // built a fresh Intl.DateTimeFormat, so /today's server render grew with the
  // listings dataset - about 600ms of it by the time the deals feed reached 480
  // rows. Count readings rather than time them: the clock is the only thing
  // here that can scale with the row count, and a timing assertion on a shared
  // CI box is a coin toss.
  it("reads the London clock once per filter, not once per row", () => {
    const now = Date.parse("2026-07-11T20:00:00.000Z");
    const rows = Array.from({ length: 500 }, (_, index) =>
      makeRow({ id: `row-${index}`, startsAt: "2026-07-11T19:30:00+01:00" }),
    );
    const readClock = vi.spyOn(Intl.DateTimeFormat.prototype, "formatToParts");
    try {
      filterTonight(rows.slice(0, 5), now);
      const few = readClock.mock.calls.length;
      readClock.mockClear();
      filterTonight(rows, now);
      const many = readClock.mock.calls.length;
      expect(many).toBe(few);
      // A handful resolves the window's two ends and their offsets. A hundred
      // times that many is the per-row reading coming back.
      expect(many).toBeLessThanOrEqual(8);
    } finally {
      readClock.mockRestore();
    }
  });
});

// Freshness guard (#408): a past-dated row (its interval already ended) must
// never be served. All fixed dates, no real clock — hermetic. NOW below is a
// fixed instant, chosen so the sport-fixtures seed's own dates exercise it.
describe("past-dated freshness guard (isPastDated / filterNotPast)", () => {
  const NOW_GUARD = Date.parse("2026-07-18T22:00:00.000Z"); // the #408 refresh instant

  it("drops an interval row whose endsAt has already passed", () => {
    const finishedDeal = makeRow({
      id: "deal-over",
      kind: "deal",
      startsAt: "2026-07-18T11:30:00+01:00",
      endsAt: "2026-07-18T14:00:00+01:00", // 13:00Z, before NOW_GUARD (22:00Z)
    });
    expect(isPastDated(finishedDeal, NOW_GUARD)).toBe(true);
    expect(filterNotPast([finishedDeal], NOW_GUARD)).toEqual([]);
  });

  it("drops a running deal once its source read is more than 30 days old", () => {
    const DAY = 24 * 60 * 60 * 1000;
    const runningDeal = (id: string, observedAt: number) =>
      makeRow({
        id,
        kind: "deal",
        startsAt: "2026-07-18T11:30:00+01:00",
        endsAt: "2026-07-19T00:00:00+01:00",
        observedAt: new Date(observedAt).toISOString(),
      });
    const fresh = runningDeal("deal-30-days", NOW_GUARD - 30 * DAY);
    const stale = runningDeal("deal-31-days", NOW_GUARD - 31 * DAY);
    const oldQuiz = makeRow({
      id: "quiz-old-read",
      startsAt: "2026-07-18T22:30:00+01:00",
      observedAt: new Date(NOW_GUARD - 90 * DAY).toISOString(),
    });

    expect(isPastDated(stale, NOW_GUARD)).toBe(true);
    expect(filterNotPast([fresh, stale, oldQuiz], NOW_GUARD).map((r) => r.id)).toEqual([
      "deal-30-days",
      "quiz-old-read",
    ]);
  });
});

describe("filterByKind + matchVenueId", () => {
  it("resolves a venueId only when absent", () => {
    const resolver = (name: string) => (name === "The Test Arms" ? "venue-xyz" : undefined);
    expect(matchVenueId(makeRow(), resolver).venueId).toBe("venue-xyz");
    expect(matchVenueId(makeRow({ venueId: "already" }), resolver).venueId).toBe("already");
    expect(matchVenueId(makeRow({ placeName: "Unknown" }), resolver).venueId).toBeUndefined();
  });
});

describe("mapThingsToDoToRows", () => {
  function result(opps: ThingsToDoOpportunity[]): ThingsToDoResult {
    return { window: "tonight", opportunities: opps };
  }

  it("keeps listed time evidence without inventing an exact start or urgency", () => {
    expect(THINGS_TO_DO_KIND_MAP).toMatchObject({ gig: "music", nightlife: "music", food_drink: "deal" });
    const rows = mapThingsToDoToRows(
      result([
        {
          title: "Jazz night",
          kind: "gig",
          timeEvidence: "Tuesdays 6:00pm-9:45pm",
          place: { name: "Blue Post", location: { lat: 51.52, lng: -0.08 } },
          source: { label: "Time Out", url: "https://timeout.com/x" },
        },
        {
          title: "£3 pints",
          kind: "food_drink",
          place: { name: "The Deal Arms" },
          source: { label: "Time Out", url: "https://timeout.com/y" },
        },
      ]),
      { now: NOW },
    );
    expect(rows.map((r) => r.kind).sort()).toEqual(["deal", "music"]);
    const music = rows.find((r) => r.kind === "music")!;
    expect(music.confidence).toBe("listed");
    expect(music.startsAt).toBeUndefined();
    expect(music.timeEvidence).toBe("Tuesdays 6:00pm-9:45pm");
    expect(laneTimeLabel(music)).toBe("Tuesdays 6:00pm-9:45pm");
    expect(
      listingUrgency(music, new Date("2026-07-11T14:23:00.000Z")),
    ).toBeNull();
    expect(music.lat).toBe(51.52);
    expect(music.detail).toContain("Listed time: Tuesdays 6:00pm-9:45pm");
  });

  it("keeps each opportunity's exact start with duplicate titles", () => {
    const rows = mapThingsToDoToRows(
      result([
        {
          title: "Timed gig",
          kind: "gig",
          startsAt: "2026-07-11T20:00:00+01:00",
          place: { name: "Venue A" },
          source: { label: "T", url: "https://t.com/a" },
        },
        {
          title: "Timed gig",
          kind: "gig",
          startsAt: "2026-07-11T22:00:00+01:00",
          place: { name: "Venue B" },
          source: { label: "T", url: "https://t.com/b" },
        },
      ]),
      { now: NOW },
    );
    expect(rows.map((row) => [row.placeName, row.startsAt])).toEqual([
      ["Venue A", "2026-07-11T20:00:00+01:00"],
      ["Venue B", "2026-07-11T22:00:00+01:00"],
    ]);
  });
});
