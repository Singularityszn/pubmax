import { describe, expect, it } from "vitest";

import {
  communityVenueSignalText,
  validateCommunityVenueSignal,
  type CommunityVenueSignal,
  type CommunityVenueSignalKey,
  type CommunityVenueSignalValue,
} from "@/lib/communityVenueSignals";
import { COMMUNITY_SIGNAL_MAX_AGE_MS } from "@/lib/communityVenueSignals";

const NOW = Date.parse("2026-07-28T20:00:00Z");

function signal(
  signalKey: CommunityVenueSignalKey,
  signalValue: CommunityVenueSignalValue,
  overrides: Partial<CommunityVenueSignal> = {},
): CommunityVenueSignal {
  return {
    venueId: "venue-xjf3n0",
    signalKey,
    signalValue,
    submittedAt: NOW,
    source: "community",
    corroborations: 1,
    ...overrides,
  };
}

describe("validateCommunityVenueSignal", () => {

  it("cleans and caps the venue id without trusting client metadata", () => {
    const result = validateCommunityVenueSignal({
      venueId: `venue-\u0007abc${"x".repeat(200)}`,
      signalKey: "door-policy",
      signalValue: "trainers",
      submittedAt: 1,
      corroborations: 99,
      source: "editorial",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toEqual({
      venueId: expect.not.stringContaining("\u0007"),
      signalKey: "door-policy",
      signalValue: "trainers",
    });
    expect(result.value.venueId).toHaveLength(64);
  });
});

describe("communityVenueSignalText", () => {

  it("does not turn one positive access report into a step-free claim", () => {
    expect(
      communityVenueSignalText(
        "step-free-venue",
        signal("step-free-venue", "step-free"),
        NOW,
      ),
    ).toEqual({
      primary: "Unknown",
      detail: "One drinker reported a step-free entrance.",
      trust: "unknown",
    });
  });

  // Ageing weakens a report, so it may only ever move to the supporting line.
  // The stale branch used to run first and promote one expired report into an
  // affirmative "the entrance was step-free" the fresh version refused to make.
  it("keeps a stale lone access report unknown at every age", () => {
    for (const signalKey of ["step-free-venue", "step-free-toilets"] as const) {
      for (const signalValue of ["step-free", "steps"] as const) {
        const text = communityVenueSignalText(
          signalKey,
          signal(signalKey, signalValue, {
            submittedAt: NOW - COMMUNITY_SIGNAL_MAX_AGE_MS - 1,
          }),
          NOW,
        );
        expect(text.primary).toBe("Unknown");
        expect(text.trust).toBe("unknown");
        expect(text.detail).toContain("This may have changed.");
      }
    }
    expect(
      communityVenueSignalText(
        "step-free-venue",
        signal("step-free-venue", "step-free", {
          submittedAt: NOW - COMMUNITY_SIGNAL_MAX_AGE_MS - 1,
        }),
        NOW,
      ).detail,
    ).toBe(
      "Older drinker reports said the entrance was step-free. This may have changed.",
    );
  });

  it("keeps a stale corroborated access answer unknown too", () => {
    const stale = signal("step-free-toilets", "step-free", {
      corroborations: 3,
      submittedAt: NOW - COMMUNITY_SIGNAL_MAX_AGE_MS - 1,
      establishedCandidate: {
        signalValue: "step-free",
        submittedAt: NOW - COMMUNITY_SIGNAL_MAX_AGE_MS - 1,
        corroborations: 3,
      },
    });
    expect(communityVenueSignalText("step-free-toilets", stale, NOW)).toEqual({
      primary: "Unknown",
      detail:
        "Older drinker reports said the toilets were step-free. This may have changed.",
      trust: "unknown",
    });
  });

  it("only confirms access when two independent drinkers back it", () => {
    expect(
      communityVenueSignalText(
        "step-free-venue",
        signal("step-free-venue", "step-free", { corroborations: 2 }),
        NOW,
      ),
    ).toEqual({
      primary: "Step-free",
      detail: "Confirmed by 2 drinkers.",
      trust: "established",
    });
  });
});
