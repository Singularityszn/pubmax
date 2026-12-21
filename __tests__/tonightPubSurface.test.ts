import { describe, expect, it } from "vitest";

import { mergeTonightListingRows } from "@/lib/tonightOutListings";
import { groupTonightListings } from "@/lib/tonightListGrouping";
import type { WhatsOnRow } from "@/lib/whatsOn";

const NOW = Date.parse("2026-09-01T00:00:00.000Z");
const NOW_ISO = new Date(NOW).toISOString();
const TONIGHT_START = new Date(NOW + 60 * 60_000).toISOString();

function row(partial: Partial<WhatsOnRow> & Pick<WhatsOnRow, "id" | "title">): WhatsOnRow {
  return {
    placeName: "Soho Theatre",
    kind: "event",
    startsAt: TONIGHT_START,
    source: { label: "Ticketmaster", url: "https://www.ticketmaster.co.uk/event/1" },
    observedAt: NOW_ISO,
    confidence: "listed",
    ...partial,
  };
}

const matchedOut = row({
  id: "tm-matched",
  title: "Quiz at the Dove",
  venueId: "venue-the-dove",
  placeName: "The Dove",
});

const unmatchedTheatre = row({
  id: "tm-o2",
  title: "Arena show",
  placeName: "The O2",
});

describe("/tonight pub surface", () => {
  it("drops unmatched Ticketmaster theatre rows and keeps only pub-matched Out events", () => {
    const merged = mergeTonightListingRows(
      [],
      [unmatchedTheatre, matchedOut],
      NOW,
      "error",
    );
    expect(merged.map((item) => item.id)).toEqual(["tm-matched"]);
  });

  it("counts rendered cards when duplicate offers expand to more venues", () => {
    const secondVenue = { ...matchedOut, id: "tm-matched-2", placeName: "Soho Theatre", venueId: "venue-soho-theatre" };
    const outEvents = [matchedOut, secondVenue];
    const merged = mergeTonightListingRows([], outEvents, NOW, "error");
    expect(groupTonightListings(merged, null)).toHaveLength(1);
  });

  it("keeps a Ticketmaster event paired with a priced pub when What's-On answered empty", () => {
    const paired = row({
      id: "tm-lyric",
      title: "Cinderella",
      placeName: "Lyric Theatre Hammersmith",
      pintBefore: {
        venueId: "venue-the-dove",
        name: "The Dove",
        priceGbp: 5.9,
        priceSource: "Pint Prices",
        priceObservedAt: "2026-08-30",
        walkMinutes: 6,
      },
    });
    const merged = mergeTonightListingRows([], [unmatchedTheatre, paired], NOW, "empty");
    expect(merged.map((item) => item.id)).toEqual(["tm-lyric"]);
  });

  it("drops What's-On rows with no listed pub and past rows from the spine", () => {
    const quiz = row({
      id: "quiz-1",
      kind: "quiz",
      title: "Quiz",
      venueId: "venue-the-dove",
      placeName: "The Dove",
      source: { label: "Pub listing", url: "https://example.com/quiz" },
    });
    const noVenue = row({
      id: "quiz-ghost",
      kind: "quiz",
      title: "Ghost quiz",
      placeName: "Somewhere",
      source: { label: "Pub listing", url: "https://example.com/ghost" },
    });
    const finished = row({
      id: "quiz-finished",
      kind: "quiz",
      title: "Finished quiz",
      venueId: "venue-the-dove",
      startsAt: new Date(NOW - 8 * 60 * 60_000).toISOString(),
      source: { label: "Pub listing", url: "https://example.com/old" },
    });
    const merged = mergeTonightListingRows(
      [quiz, noVenue, finished],
      [],
      NOW,
      "ready",
    );
    expect(merged.map((item) => item.id)).toEqual(["quiz-1"]);
  });
});
