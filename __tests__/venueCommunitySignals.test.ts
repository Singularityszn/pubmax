import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import VenueCommunitySignals from "@/components/map/VenueCommunitySignals";
import { COMMUNITY_SIGNAL_MAX_AGE_MS } from "@/lib/communityVenueSignals";
import type { CommunityVenueSignal } from "@/lib/communityVenueSignals";

const NOW = Date.now();

function render(
  signals: CommunityVenueSignal[] = [],
  readStatus: "idle" | "loading" | "ready" | "degraded" = "ready",
) {
  return renderToStaticMarkup(
    createElement(VenueCommunitySignals, {
      venueId: "venue-xjf3n0",
      venueName: "Arnos Arms",
      signals,
      readStatus,
      submitting: false,
      onSubmit: async () => ({ ok: true as const }),
      canSubmit: true,
      now: NOW,
    }),
  );
}

describe("VenueCommunitySignals", () => {
  it("keeps the collapsed summary unknown when access reports have aged out", () => {
    const stale = NOW - COMMUNITY_SIGNAL_MAX_AGE_MS - 1;
    const html = render([
      {
        venueId: "venue-xjf3n0",
        signalKey: "step-free-venue",
        signalValue: "step-free",
        submittedAt: stale,
        source: "community",
        corroborations: 1,
      },
      {
        venueId: "venue-xjf3n0",
        signalKey: "step-free-toilets",
        signalValue: "step-free",
        submittedAt: stale,
        source: "community",
        corroborations: 1,
      },
    ]);
    expect(html).toContain("Access unknown");
    expect(html).not.toContain("Access reported");
    expect(html).not.toContain("Entrance unknown");
    expect(html).toContain("This may have changed.");
  });
});
