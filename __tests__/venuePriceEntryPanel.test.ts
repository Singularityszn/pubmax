import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import VenuePriceEntryPanel from "@/components/map/inspector/VenuePriceEntryPanel";
import type { CommunityPricesState } from "@/components/map/useCommunityPrices";

const NOW = Date.now();

const authState = vi.hoisted(() => ({
  current: {} as Record<string, unknown>,
}));

vi.mock("@/components/auth/authContext", () => ({
  useAuth: () => authState.current,
}));

const communityPrices = {
  byVenueId: new Map(),
  signalsByVenueId: new Map([
    [
      "venue-fixture",
      [
        {
          venueId: "venue-fixture",
          signalKey: "character",
          signalValue: "rough",
          submittedAt: NOW,
          source: "community",
          corroborations: 1,
        },
      ],
    ],
  ]),
  freshestByVenueId: new Map(),
  venuePriceStatus: new Map([["venue-fixture", "ready"]]),
  loadVenue: vi.fn(),
  submit: vi.fn(),
  submitVenueSignal: vi.fn(),
  submitting: false,
} as unknown as CommunityPricesState;

function renderEntry({
  canSubmitPrice,
  showSignInGate,
  includeSignals,
}: {
  canSubmitPrice: boolean;
  showSignInGate: boolean;
  includeSignals?: boolean;
}): string {
  return renderToStaticMarkup(
    createElement(VenuePriceEntryPanel, {
      venueId: "venue-fixture",
      venueName: "Fixture Arms",
      communityPrices,
      canSubmitPrice,
      showSignInGate,
      authLoading: false,
      focusRequest: 1,
      ...(includeSignals === undefined ? {} : { includeSignals }),
    }),
  );
}

describe("price contribution auth destination", () => {
  it("allows a price draft before sign-in but withholds submission", () => {
    authState.current = {
      user: null,
      loading: false,
      configured: true,
      // A SETTLED signed-out drinker. Without this the provider has not
      // answered, SignInButton withholds itself by design, and the gate would
      // render its heading over no way in - which is the opposite of what this
      // test is about.
      supabaseAuthState: "signed-out",
      socialProviders: { google: false, microsoft: false },
      signInWithGoogle: vi.fn(),
      signInWithMicrosoft: vi.fn(),
      signInWithEmail: vi.fn(),
      cancelAuthAttempt: vi.fn(),
      signOut: vi.fn(),
    };

    const html = renderEntry({
      canSubmitPrice: false,
      showSignInGate: true,
    });

    expect(html).toContain("What did you pay?");
    expect(html).toContain('inputMode="decimal"');
    expect(html).toContain("We keep the amount while you sign in.");
    expect(html).toContain("Email me a link");
    expect(html).not.toContain("venuePriceSubmit");
    expect(html).toContain("What drinkers noticed");
    expect(html).toContain("One drinker called it rough.");
    expect(html).toContain("Sign in to add what you noticed.");
    expect(html).not.toContain("Add what you noticed");
  });
});
