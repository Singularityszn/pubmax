import { describe, expect, it } from "vitest";

import { canonicalPintPriceInput } from "@/lib/canonicalPintPriceInput";
import type { Venue } from "@/lib/venues";
import {
  planAccessEvidenceForVenue,
  planOpeningSchedulesForVenues,
  planPriceEvidenceForVenues,
} from "@/lib/planRouteEvidence.server";
import {
  loadWetherspoonsDirectoryPubs,
  matchWetherspoonsDirectoryPub,
} from "@/lib/wetherspoonsMatch.server";

const ICE_WHARF = {
  id: "venue-17u2i1w",
  name: "The Ice Wharf - JD Wetherspoon",
  area: "Camden",
  lat: 51.5404,
  lng: -0.145649,
};

describe("canonical Plan evidence adapters", () => {
  it("attributes the price to the publisher of its own row", () => {
    const now = Date.parse("2026-11-20T12:00:00Z");
    const venue = { kind: "pub", cheapestPrice: 5, prices: [{
      price_gbp: 5, pint_name: "Beer", measure: "pint", source_datasets: "pub",
      pub_url: "https://example.com/menu", constructed_pub_url: "", scraped_at_values: "2026-11-19",
    }] } as unknown as Venue;
    expect(canonicalPintPriceInput(venue, now)).toMatchObject({
      pence: 500, label: "example.com", url: "https://example.com/menu",
    });
  });
  it("joins venue ids to attributable pence and confidence state", async () => {
    // Date the confidence check from this branch menu, independent of the older London archive.
    const observedAt = "2026-11-19T22:05:09.267Z";
    const seventeenDays = 17 * 24 * 60 * 60 * 1000;
    const evidence = await planPriceEvidenceForVenues([ICE_WHARF], Date.parse(observedAt) + seventeenDays);
    expect(evidence.get(ICE_WHARF.id)).toMatchObject({
      pence: 220,
      confidenceState: "aging",
      source: {
        // The publisher's name alone. Raw dataset ids read as plumbing beside
        // a price, so they stay off the label (report D12).
        label: "Spooners",
        url: "https://chneau.github.io/spooners/?venue=2450",
        observedAt,
      },
    });
  });

  it("uses the matched opening row's observation and keeps it a weekly schedule", async () => {
    // The stamp is DERIVED from the directory row the venue joins, so a
    // directory refresh moves this expectation with it instead of breaking it.
    const directoryRow = matchWetherspoonsDirectoryPub(ICE_WHARF, await loadWetherspoonsDirectoryPubs());
    expect(directoryRow).not.toBeNull();
    const schedules = await planOpeningSchedulesForVenues([ICE_WHARF]);
    expect(schedules.get(ICE_WHARF.id)).toMatchObject({
      venueListedOpen: true,
      ranges: expect.arrayContaining([expect.objectContaining({ weekday: expect.any(String) })]),
      source: { observedAt: new Date(directoryRow!.observedAt).toISOString() },
    });
  });

  it("does not project seated service into reliable-seating evidence", () => {
    expect(planAccessEvidenceForVenue(ICE_WHARF)).toMatchObject({ stepFree: { confirmed: true } });
    expect(planAccessEvidenceForVenue(ICE_WHARF)).not.toHaveProperty("seating");
    expect(planAccessEvidenceForVenue(ICE_WHARF)).not.toHaveProperty("lowNoise");
  });
});
