// The Year in Pints counts only what a person recorded (lib/yearJourney.ts).
// A wrong count here tells somebody they went, or drank, where they did not.

import { describe, expect, it } from "vitest";

import { yearChapters, yearJourney, type YearRecords } from "@/lib/yearJourney";

const NOTHING: YearRecords = { year: 2026, today: "2026-12-24", diary: [], crawls: [], nightsKeptDays: [], drops: [] };

function read(records: Partial<YearRecords>) {
  return yearJourney({ ...NOTHING, ...records });
}

describe("what counts as a visit", () => {
  it("never counts a planned stop, a price log or a kept night as a pub visited", () => {
    const journey = read({
      crawls: [{ stopIds: ["venue-a", "venue-b"], visited: ["venue-a", "venue-stray"], startedAt: "2026-05-01T19:00:00Z" }],
      drops: [{ venueId: "venue-c", createdAt: "2026-05-02T19:00:00Z", drink: "Guinness", priceGbp: 6 }],
      nightsKeptDays: ["2026-06-01"],
    });
    expect(journey).toMatchObject({ pubs: 1, days: 1, drinks: 1, topPubs: [{ venueId: "venue-a", visits: 1 }] });
  });

  it("leaves out other years and days that have not happened", () => {
    const row = { venueId: "venue-a", venueName: "The Lamb" };
    expect(read({ diary: ["2025-12-31", "2026-12-25", "2027-01-01"].map((visitedOn) => ({ ...row, visitedOn })) }).pubs).toBe(0);
  });
});

describe("which chapters a year can fill", () => {
  it("leaves out the chapter with nothing in it", () => {
    const visits = read({ diary: [{ venueId: "venue-a", venueName: "The Lamb", visitedOn: "2026-05-01" }] });
    expect(yearChapters(visits)).toEqual(["opening", "pubs", "months", "timeline"]);
  });
});
