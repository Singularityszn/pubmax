import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import VenuePriceSubmit from "@/components/map/VenuePriceSubmit";
import PriceEvidenceMissionSlot from "@/components/nearme/PriceEvidenceMissionSlot";
import type { CommunityPricesState } from "@/components/map/useCommunityPrices";
import type { PriceEvidenceMission } from "@/lib/priceEvidenceMissions";

vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => ({
    user: { id: "signed-in" },
    handle: "night_owl",
    identityResolved: true,
    loading: false,
    configured: true,
  }),
}));

vi.mock("@/components/identity/ContributionGateDialog", () => ({
  useContributionGate: () => ({
    requestContribution: async (run: (auth: { accessToken: string }) => Promise<void>) => {
      await run({ accessToken: "token" });
    },
    contributionGateDialog: null,
  }),
}));

const communityPrices = {
  byVenueId: new Map(),
  signalsByVenueId: new Map(),
  freshestByVenueId: new Map(),
  venuePriceStatus: new Map([["venue-live", "ready"]]),
  loadVenue: vi.fn(),
  submit: vi.fn(),
  submitVenueSignal: vi.fn(),
  submitting: false,
} as unknown as CommunityPricesState;

const provisional: PriceEvidenceMission = {
  venueId: "venue-live",
  reason: "provisional",
  drinkCategory: "wine",
  observedAt: Date.parse("2026-08-16T18:00:00.000Z"),
};

describe("price evidence mission render", () => {
  it("shows one ranked mission above the near form and names the category", () => {
    const html = renderToStaticMarkup(
      createElement(PriceEvidenceMissionSlot, {
        mission: provisional,
        venueName: "The Crown",
        surface: "near",
        communityPrices,
        replaceEstimate: false,
        onDismiss: () => undefined,
      }),
    );
    expect(html).toContain("Check the wine price at The Crown");
    expect(html).toContain("Log it");
    expect(html).toContain("Not now");
    expect(html).not.toContain("venuePriceSubmit");
    expect(html).not.toContain("4.20");
  });

  it("locks a known category and offers no one-tap agreement", () => {
    const html = renderToStaticMarkup(
      createElement(VenuePriceSubmit, {
        venueId: "venue-live",
        venueName: "The Crown",
        communityPrices,
        baselinePriceGbp: 4.2,
        mission: { reason: "stale", drinkCategory: "beer", surface: "map" },
      }),
    );
    expect(html).toContain("vpsubLockedDrink");
    expect(html).toContain(">Beer<");
    // The DRINK is locked: no category chip row. The MEASURE is a different
    // question and is still asked, because a mission that locked beer has said
    // nothing about whether this figure is a pint (review finding F-2).
    expect(html).not.toContain("vpsubCats");
    expect(html).toContain("measureChips");
    expect(html).not.toContain("Quick-add price");
    expect(html).toContain('value=""');
  });
});
