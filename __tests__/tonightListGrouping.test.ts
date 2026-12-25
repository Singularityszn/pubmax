import { describe, expect, it } from "vitest";

import { groupTonightListings } from "@/lib/tonightListGrouping";
import type { WhatsOnRow } from "@/lib/whatsOn";

// A well-formed Tonight listing; override per case. Distinct ids so stable
// tiebreaks are observable. Same shape as dealsDigest.test's fixture.
let seq = 0;
function makeRow(overrides: Partial<WhatsOnRow> = {}): WhatsOnRow {
  seq += 1;
  return {
    id: `row-${seq}`,
    placeName: `The Test Arms ${seq}`,
    kind: "deal",
    startsAt: "2026-07-23T18:00:00+01:00",
    title: "Curry Club",
    source: { label: "Chain Co", url: "https://chain.example/deal" },
    observedAt: "2026-07-23T06:00:00.000Z",
    confidence: "listed",
    ...overrides,
  };
}

// A near point in central London; venues placed east of it so a larger lng is
// farther away, making "nearest" deterministic.

describe("groupTonightListings", () => {
  it("keeps one quiz company's quizzes at different pubs as separate cards", () => {
    // Question One titles every venue's quiz the same way, at the same time.
    const quiz = (placeName: string, venueId?: string) =>
      makeRow({
        kind: "quiz",
        title: "Pub quiz - Wednesdays 7:30pm",
        placeName,
        ...(venueId ? { venueId } : {}),
        source: { label: "Question One", url: `https://questionone.com/venues/${placeName}/` },
      });
    const grouped = groupTonightListings(
      [quiz("Royal Oak, Bethnal Green", "venue-a"), quiz("Eagle, Hoxton", "venue-b"), quiz("Royal Oak, Borough")],
      null,
    );
    expect(grouped).toHaveLength(3);
    expect(grouped.every((group) => group.venueCount === 1 && group.alternates.length === 0)).toBe(true);
  });

  it("keeps distinct SOURCES apart (never collapses across publishers)", () => {
    const rows = [
      makeRow({ placeName: "A", source: { label: "Chain Co", url: "https://a.example" } }),
      makeRow({ placeName: "B", source: { label: "Rival Co", url: "https://b.example" } }),
    ];
    expect(groupTonightListings(rows, null)).toHaveLength(2);
  });

  it("keeps distinct SCHEDULES apart", () => {
    // Same title + source + kind, different start times: one syndicated name run at
    // two different times is two offers, not one.
    const rows = [
      makeRow({ placeName: "Early", startsAt: "2026-07-23T18:00:00+01:00" }),
      makeRow({ placeName: "Late", startsAt: "2026-07-23T21:00:00+01:00" }),
    ];
    expect(groupTonightListings(rows, null)).toHaveLength(2);
  });

  it("keeps different listed-time evidence separate", () => {
    const rows = [
      makeRow({
        placeName: "Early",
        startsAt: undefined,
        timeEvidence: "Doors 6pm",
        listedWindow: "tonight",
      }),
      makeRow({
        placeName: "Late",
        startsAt: undefined,
        timeEvidence: "Doors 9pm",
        listedWindow: "tonight",
      }),
    ];

    expect(groupTonightListings(rows, null)).toHaveLength(2);
  });
});
