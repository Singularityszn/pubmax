import { describe, expect, it, vi } from "vitest";

import { buildBarTab, normalizePintDrop, type FeedItem, type PintDropDTO } from "@/lib/feed";

const ledger = vi.hoisted(() => ({ tab: null as import("@/lib/feed").BarTab | null }));
vi.mock("@/components/ledger/LedgerLive", () => ({
  useLedgerLive: () => ({ state: { status: "ready", log: { barTab: ledger.tab } }, reload: () => {} }),
}));

// A minimal public DTO (the shape listVisible returns), overridable per-test.
function dto(overrides: Partial<PintDropDTO> = {}): PintDropDTO {
  return {
    id: "d1",
    handle: "old_ken",
    priceGbp: 4.5,
    measure: "pint",
    drink: "Guinness",
    passedDownNote: "My grandad drank here in the 70s.",
    era: "1970s",
    provenance: "contributor",
    venueId: "venue-abc",
    createdAt: "2026-07-05T20:00:00.000Z",
    vibeTags: [],
    pintPhotoUrl: "https://cdn.example/pint.jpg",
    venuePhotoUrl: null,
    ...overrides,
  };
}

function item(overrides: Partial<FeedItem> = {}): FeedItem {
  return {
    type: "pint_drop",
    id: "x",
    createdAt: "2026-07-05T20:00:00.000Z",
    handle: "h",
    venueId: "venue-abc",
    venueName: "The Test Tavern",
    venueMapUrl: "/map?sel=venue-abc",
    photoUrls: [],
    caption: "",
    priceGbp: null,
    measure: "pint",
    vibeTags: [],
    provenance: "contributor",
    drink: "",
    era: "",
    ...overrides,
  };
}

describe("buildBarTab", () => {
  it("compares only pint prices and retains each serving", () => {
    const tab = buildBarTab([
      normalizePintDrop(dto({ id: "half", priceGbp: 2.5, measure: "half" })),
      normalizePintDrop(dto({ id: "pint", priceGbp: 5, measure: "pint" })),
    ]);
    expect(tab.cheapestGbp).toBe(5);
    expect(tab.tiles.find((tile) => tile.id === "half")).toMatchObject({ measure: "half" });
  });

  it("surfaces the cheapest visible price for the header stamp", () => {
    const tab = buildBarTab([
      item({ id: "a", priceGbp: 6.2 }),
      item({ id: "b", priceGbp: 4.1 }),
      item({ id: "c", priceGbp: null }),
    ]);
    expect(tab.cheapestGbp).toBe(4.1);
  });
});
