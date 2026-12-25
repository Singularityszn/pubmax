import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import VenueDrinkPrices from "@/components/map/VenueDrinkPrices";
import VenuePriceSubmit from "@/components/map/VenuePriceSubmit";
import type { CommunityPricesState } from "@/components/map/useCommunityPrices";
import type { CommunityPrice } from "@/lib/communityPrice";
import { CATEGORY_META, type DrinkCategory } from "@/lib/drinks";
import type { VenuePriceReadStatus } from "@/lib/mapExperienceLens";

const authState = vi.hoisted(() => ({
  current: { user: { id: "acct-1" }, loading: false } as Record<string, unknown>,
}));

vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => authState.current,
}));

const communityPrices = {
  byVenueId: new Map(),
  signalsByVenueId: new Map(),
  freshestByVenueId: new Map(),
  venuePriceStatus: new Map(),
  loadVenue: vi.fn(),
  submit: vi.fn(),
  submitVenueSignal: vi.fn(),
  submitting: false,
  reportPrice: vi.fn(),
  reportedIds: new Set<string>(),
} as unknown as CommunityPricesState;

function price(
  drinkCategory: DrinkCategory,
  priceGbp: number,
  submittedAt: number,
): CommunityPrice {
  return {
    id: `obs-${drinkCategory}`,
    venueId: "the-crown",
    drinkCategory,
    priceGbp,
    submittedAt,
    source: "community",
    corroborations: 2,
  };
}

const NOW = Date.parse("2026-08-10T19:00:00Z");

function renderVenuePrices({
  rows,
  activeLane,
  laneNoun,
  readStatus = "ready",
  canLog = true,
}: {
  rows: CommunityPrice[] | undefined;
  activeLane: DrinkCategory;
  laneNoun: string;
  readStatus?: VenuePriceReadStatus;
  canLog?: boolean;
}) {
  return renderToStaticMarkup(
    createElement(VenueDrinkPrices, {
      venueId: "the-crown",
      venueName: "The Crown",
      rows,
      activeLane,
      laneNoun,
      readStatus,
      communityPrices,
      onLogPrice: vi.fn(),
      canLog,
    }),
  );
}

describe("VenueDrinkPrices", () => {
  it("never merges two drinks into one figure", () => {
    // Each row prints its own tag beside its own figure, so a cocktail map
    // cannot make a coffee price read as the cocktail price.
    const html = renderVenuePrices({
      rows: [price("beer", 6.2, NOW), price("cocktail", 12, NOW - 5_000)],
      activeLane: "cocktail",
      laneNoun: "cocktail",
    });
    expect(html).toContain("£12.00");
    expect(html).toContain("£6.20");
    expect(html).toContain(CATEGORY_META.cocktail.label);
    expect(html).toContain(CATEGORY_META.beer.label);
    // One row per drink, and no combined or averaged figure anywhere.
    expect(html.match(/£12\.00/g)).toHaveLength(1);
    expect(html.match(/£6\.20/g)).toHaveLength(1);
  });
});

describe("VenuePriceSubmit", () => {
  it("shows euros and euro quick-add chips for an Irish venue", () => {
    const html = renderToStaticMarkup(
      createElement(VenuePriceSubmit, {
        venueId: "venue-ie-r3",
        venueName: "The Crown",
        communityPrices,
        currency: "EUR",
      }),
    );
    expect(html).toContain(
      'aria-label="Price of a beer at The Crown, in euros"',
    );
    expect(html).toContain("€5.00");
    expect(html).toContain("Up to €30 a drink");
    expect(html).not.toContain("£");
  });
});
