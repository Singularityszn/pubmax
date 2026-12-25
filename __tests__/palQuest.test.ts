import { describe, expect, it } from "vitest";

import { landmarkById } from "@/lib/landmarks";
import {
  PAL_PASSPORT_ANYWHERE,
  PAL_PASSPORT_AREA_LANDMARKS,
  PAL_PASSPORT_PLAIN_MARK,
  PAL_QUEST_STAMPS_KEY,
  palPassportPages,
  palQuestStampToday,
  parsePalQuestStamps,
  readPalQuestStamps,
  stampPalQuest,
} from "@/lib/palQuest";

function memoryStore(initial?: unknown) {
  const map = new Map<string, string>();
  if (initial !== undefined) map.set(PAL_QUEST_STAMPS_KEY, JSON.stringify(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    raw: () => map.get(PAL_QUEST_STAMPS_KEY),
  };
}

// In summer London is an hour ahead of UTC: 23:30 UTC on 1 July is 00:30 on
// 2 July in London, so a quest answered then belongs to 2 July.
const lateSummerNight = new Date("2026-07-01T23:30:00Z");
const autumnDay = new Date("2026-10-30T15:00:00Z");

describe("the Pal's stamp book", () => {
  it("keeps one stamp a day, newest first, and drops anything it cannot read", () => {
    expect(parsePalQuestStamps(null)).toEqual([]);
    expect(parsePalQuestStamps("not json")).toEqual([]);
    expect(parsePalQuestStamps(JSON.stringify({ day: "2026-10-30" }))).toEqual([]);
    expect(
      parsePalQuestStamps(
        JSON.stringify([
          { day: "2026-10-28", venueId: "venue-a", venueName: " The Lamb " },
          { day: "2026-10-30", venueId: "venue-b", venueName: "The Crown" },
          { day: "2026-10-30", venueId: "venue-c", venueName: "A second on the same day" },
          { day: "30/10/2026", venueId: "venue-d", venueName: "Bad day" },
          { day: "2026-10-29", venueId: "", venueName: "No pub" },
          { day: "2026-10-29", venueId: "venue-e", venueName: "  " },
          "junk",
        ]),
      ),
    ).toEqual([
      { day: "2026-10-30", venueId: "venue-b", venueName: "The Crown" },
      { day: "2026-10-28", venueId: "venue-a", venueName: "The Lamb" },
    ]);
  });

  it("stamps the London day's first answer only; a second price that day stamps nothing and claims nothing", () => {
    const store = memoryStore();
    expect(stampPalQuest({ venueId: "venue-a", venueName: "The Lamb" }, autumnDay, store)).toEqual(
      { day: "2026-10-30", venueId: "venue-a", venueName: "The Lamb" },
    );
    // The same day answered again (here, or in another tab) adds no stamp, so
    // the second pub is never shown as the first one's stamp.
    expect(stampPalQuest({ venueId: "venue-b", venueName: "The Crown" }, autumnDay, store)).toBeNull();
    expect(readPalQuestStamps(store)).toEqual([{ day: "2026-10-30", venueId: "venue-a", venueName: "The Lamb" }]);
    expect(palQuestStampToday(readPalQuestStamps(store), autumnDay)?.venueName).toBe("The Lamb");
    expect(palQuestStampToday(readPalQuestStamps(store), new Date("2026-10-31T12:00:00Z"))).toBeNull();
  });

  it("buckets on the London day, not the UTC one", () => {
    const store = memoryStore();
    stampPalQuest({ venueId: "venue-a", venueName: "The Lamb" }, lateSummerNight, store);
    expect(readPalQuestStamps(store)[0]!.day).toBe("2026-07-02");
  });
});

describe("the price passport", () => {
  it("opens one page per area, the newest page first, and gathers older stamps on one page", () => {
    const pages = palPassportPages([
      { day: "2026-10-27", venueId: "venue-c", venueName: "The Bell", area: "Camden" },
      { day: "2026-10-30", venueId: "venue-a", venueName: "The Lamb", area: "Southwark" },
      { day: "2026-10-28", venueId: "venue-d", venueName: "The Swan" },
      { day: "2026-10-29", venueId: "venue-b", venueName: "The Crown", area: "Camden" },
    ]);
    expect(pages.map((page) => page.area)).toEqual(["Southwark", "Camden", PAL_PASSPORT_ANYWHERE]);
    expect(pages[1]!.stamps.map((stamp) => stamp.venueName)).toEqual(["The Crown", "The Bell"]);
    expect(palPassportPages([])).toEqual([]);
  });

  it("names, for every area in the table, a curated landmark of that area that wears that mark", () => {
    for (const [area, { mark, landmarkId }] of Object.entries(PAL_PASSPORT_AREA_LANDMARKS)) {
      const landmark = landmarkById(landmarkId);
      expect(landmark, `${area}: ${landmarkId}`).toBeDefined();
      expect(landmark!.icon, `${area}: ${landmarkId}`).toBe(mark);
      expect(mark).not.toBe(PAL_PASSPORT_PLAIN_MARK);
    }
  });
});
