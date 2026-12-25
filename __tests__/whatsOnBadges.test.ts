import { describe, expect, it } from "vitest";

import type { WhatsOnKind, WhatsOnRow } from "@/lib/whatsOn";
import {
  laneCardsFromRows,
  listingUrgency,
  summariseWhatsOnByVenue,
} from "@/lib/whatsOnBadges";
import { defined } from "@/__tests__/helpers/defined";

function row(overrides: Partial<WhatsOnRow> & { kind: WhatsOnKind }): WhatsOnRow {
  return {
    id: `row-${Math.random().toString(36).slice(2)}`,
    placeName: "The Test Arms",
    // 2026-07-12 20:00 BST → 19:00Z
    startsAt: "2026-07-12T19:00:00.000Z",
    title: `${overrides.kind} night`,
    source: { label: "Organiser", url: "https://example.com/e" },
    observedAt: "2026-07-12T09:00:00.000Z",
    confidence: "listed",
    ...overrides,
  };
}

describe("summariseWhatsOnByVenue (badge join)", () => {
  it("joins on venueId only and drops rows without one", () => {
    const rows = [
      row({ kind: "quiz", venueId: "v1" }),
      row({ kind: "sport", venueId: "v1" }),
      row({ kind: "music" }), // no venueId → dropped from badge join
    ];
    const map = summariseWhatsOnByVenue(rows);
    expect(map.size).toBe(1);
    expect(map.has("v1")).toBe(true);
    expect(map.get("v1")?.count).toBe(2);
  });
});

describe("laneCardsFromRows", () => {
  it("surfaces every fixture before repeating one fixture at another pub", () => {
    // Live 25 Sep: the spine flattens each fixture family hero-first, so two
    // rugby fixtures across 58 pubs arrive as 58 Harlequins rows then 58
    // Northampton rows. The 5-card cap used to show only Harlequins.
    const fanned = (title: string) =>
      Array.from({ length: 6 }, (_, i) =>
        row({ kind: "sport", venueId: `${title}-pub-${i}`, title }),
      );
    const rows = [...fanned("Harlequins v Bath"), ...fanned("Northampton Saints v Newcastle")];
    const cards = laneCardsFromRows(rows, { limit: 5 });
    expect(cards).toHaveLength(5);
    expect(cards.slice(0, 2).map((card) => card.title)).toEqual([
      "Harlequins v Bath",
      "Northampton Saints v Newcastle",
    ]);
    expect(cards.map((card) => card.venueId)).toEqual([
      "Harlequins v Bath-pub-0",
      "Northampton Saints v Newcastle-pub-0",
      "Harlequins v Bath-pub-1",
      "Harlequins v Bath-pub-2",
      "Harlequins v Bath-pub-3",
    ]);
  });

  it("carries venueId + price and a London time for timed kinds", () => {
    const [card] = laneCardsFromRows([
      row({ kind: "quiz", venueId: "v1", priceGbp: 2 }),
    ]);
    expect(defined(card).venueId).toBe("v1");
    expect(defined(card).priceGbp).toBe(2);
    expect(defined(card).timeLabel).toBe("8:00 pm"); // 19:00Z = 20:00 BST
  });
});

describe("listingUrgency", () => {
  const now = new Date("2026-07-12T18:35:00.000Z"); // 19:35 BST

  it("returns null for untimed kinds, ended listings, or bad starts", () => {
    expect(listingUrgency(row({ kind: "sport" }), now)).toBeNull();
    expect(
      listingUrgency(
        row({ kind: "deal", startsAt: "2026-07-12T17:00:00.000Z", endsAt: "2026-07-12T18:00:00.000Z" }),
        now,
      ),
    ).toBeNull();
    expect(listingUrgency(row({ kind: "deal", startsAt: "not-a-date" }), now)).toBeNull();
  });
});
