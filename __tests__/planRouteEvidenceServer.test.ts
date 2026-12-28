import { describe, expect, it, vi } from "vitest";

import { canonicalPintPriceInput } from "@/lib/canonicalPintPriceInput";
import { openStateForWetherspoonsPub } from "@/lib/openNow";
import { assessOpeningSchedule } from "@/lib/planRouteEvidence";
import * as directory from "@/lib/wetherspoonsMatch.server";
import type { Venue } from "@/lib/venues";
import {
  planAccessEvidenceForVenue,
  planOpeningSchedulesForVenues,
  planPriceEvidenceForVenues,
} from "@/lib/planRouteEvidence.server";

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
    const observedAt = "2026-12-27T00:00:00.000Z";
    const seventeenDays = 17 * 24 * 60 * 60 * 1000;
    const evidence = await planPriceEvidenceForVenues([ICE_WHARF], Date.parse(observedAt) + seventeenDays);
    expect(evidence.get(ICE_WHARF.id)).toMatchObject({
      pence: 220,
      confidenceState: "aging",
      source: {
        // The publisher's name alone. Raw dataset ids read as plumbing beside
        // a price, so they stay off the label (report D12).
        label: "Pintchecker",
        url: "https://pintchecker.co.uk/venue/2450",
        observedAt,
      },
    });
  });

  it("uses the matched opening row's observation and keeps it a weekly schedule", async () => {
    // The stamp is DERIVED from the directory row the venue joins, so a
    // directory refresh moves this expectation with it instead of breaking it.
    const directoryRow = directory.wetherspoonsDirectoryMatcher(await directory.loadWetherspoonsDirectoryPubs())(ICE_WHARF);
    expect(directoryRow).not.toBeNull();
    const schedules = await planOpeningSchedulesForVenues([ICE_WHARF]);
    expect(schedules.get(ICE_WHARF.id)).toMatchObject({
      venueListedOpen: true,
      ranges: expect.arrayContaining([expect.objectContaining({ weekday: expect.any(String) })]),
      source: { observedAt: new Date(directoryRow!.observedAt).toISOString() },
    });
  });

  it("uses each date's sessions for Open now and a timed stop, and claims nothing for a blank or disputed date", async ({ onTestFinished }) => {
    const row = directory.wetherspoonsDirectoryMatcher(await directory.loadWetherspoonsDirectoryPubs())(ICE_WHARF)!;
    const pub = {
      ...row,
      observedAt: "2026-12-28T12:00:00Z",
      regularOpeningTimes: [
        { day_of_the_week: "Thursday", opening_time: "08:00", closing_time: "02:00" },
        { day_of_the_week: "Friday", opening_time: "08:00", closing_time: "01:00" },
      ],
      holidayOpeningTimes: [{ holiday_type: "Holidays", holiday_details: [
        { day: "Thu December 31st", date: "20261231", opening_time: "08:00", closing_time: "15:00" },
        { day: "Thu December 31st", date: "20261231", opening_time: "17:00", closing_time: "01:00" },
        { day: "Fri January 1st", date: "20270101", opening_time: "08:00", closing_time: "23:00" },
        { day: "Sat January 2nd", date: "20270102", opening_time: "08:00", closing_time: "00:00" },
        { day: "Sat January 2nd", date: "20270102", opening_time: "08:00", closing_time: "01:00" },
        { day: "Fri January 8th", date: "20270108", opening_time: null, closing_time: null },
      ] }],
    };
    const mock = vi.spyOn(directory, "loadWetherspoonsDirectoryPubs").mockResolvedValueOnce([pub]);
    onTestFinished(() => { mock.mockRestore(); });
    const schedule = (await planOpeningSchedulesForVenues([ICE_WHARF])).get(ICE_WHARF.id)!;
    for (const [time, map, plan] of [
      ["2026-12-31T14:30Z", true, "listed_closed"],
      ["2026-12-31T16:00Z", false, "listed_closed"],
      ["2026-12-31T23:45Z", true, "listed_open"],
      ["2027-01-01T00:30Z", true, "listed_closed"],
      ["2027-01-01T01:00Z", false, "listed_closed"],
      ["2027-01-01T23:30Z", false, "listed_closed"],
      ["2027-01-02T12:00Z", "unknown", "unknown"],
      ["2027-01-08T12:00Z", "unknown", "unknown"],
      ["2027-01-15T12:00Z", true, "listed_open"],
    ] as const) {
      const start = new Date(time);
      const visit = { startsAt: time, endsAt: new Date(start.getTime() + 50 * 60_000).toISOString() };
      expect(openStateForWetherspoonsPub(pub, start), time).toBe(map);
      expect(assessOpeningSchedule(schedule, visit, start.getTime()).state, time).toBe(plan);
    }
  });

  it("does not project seated service into reliable-seating evidence", () => {
    expect(planAccessEvidenceForVenue(ICE_WHARF)).toMatchObject({ stepFree: { confirmed: true } });
    expect(planAccessEvidenceForVenue(ICE_WHARF)).not.toHaveProperty("seating");
    expect(planAccessEvidenceForVenue(ICE_WHARF)).not.toHaveProperty("lowNoise");
  });
});
