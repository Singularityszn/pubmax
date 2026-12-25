// THE VENUE TRUTH CONTRACT, table-driven over known / unknown / stale /
// restricted combinations.
//
// Every case here is one of the seven distinctions in
// `VENUE_TRUTH_DISTINCTIONS` said out loud. The three production readings that
// started this (Astra finding F03, `GET /api/venue/venue-p7p18j`, 6 September
// 2026) each appear as a named case, so the fix cannot silently come undone.

import { describe, expect, it } from "vitest";

import { canGroupGetIn, estimateBusyness } from "@/lib/busyness";
import { NIGHT_AREAS } from "@/lib/nightAreas";
import { nightAreaForPoint } from "@/lib/pricedLanding";
import {
  AREA_CORE_RADIUS_FRACTION,
  amenityStatusFromValue,
  areaClaimLabel,
  getInConfidence,
  venueAreaClaim,
  type AmenityStatus,
  type GetInEvidence,
} from "@/lib/venueTruth";

const LONDON_AREAS = NIGHT_AREAS.filter((area) => area.cityId === "london");

/** The Three Tuns at the LSE student centre, the venue the audit measured. */
const THREE_TUNS = { longitude: -0.117513, latitude: 51.5148 };

describe("amenities: blank is unknown, never false", () => {
  const CASES: Array<[raw: string, expected: AmenityStatus]> = [
    ["Yes", "known-true"],
    ["yes", "known-true"],
    ["y", "known-true"],
    ["true", "known-true"],
    ["1", "known-true"],
    ["yes (fri & sat)", "known-true"],
    ["yes sundays", "known-true"],
    ["No", "known-false"],
    ["none", "known-false"],
    ["false", "known-false"],
    ["", "unknown"],
    ["   ", "unknown"],
    ["Dog friendly", "unknown"],
    ["every day", "unknown"],
    // A value saying the question was NOT ANSWERED is unknown, never a stated
    // absence: the no-shaped alternative `n` used to match the `n` of "n/a",
    // because `/` is a word boundary, so "N/A" read as its own opposite.
    ["N/A", "unknown"],
    ["n/a", "unknown"],
    ["N/a", "unknown"],
    ["na", "unknown"],
    ["n.a.", "unknown"],
    ["Not applicable", "unknown"],
    ["unknown", "unknown"],
    ["TBC", "unknown"],
    ["-", "unknown"],
    ["?", "unknown"],
    // And the words that really do state an absence still do.
    ["no", "known-false"],
    ["no food", "known-false"],
    ["n", "known-false"],
    ["none at all", "known-false"],
  ];

  it.each(CASES)("reads %s as %s", (raw, expected) => {
    expect(amenityStatusFromValue(raw)).toBe(expected);
  });
});

describe("getting in: a positive answer is gated on evidence", () => {
  const evidence = (over: Partial<GetInEvidence> = {}): GetInEvidence => ({
    openState: true,
    reportCount: 2,
    busynessSource: "community-report",
    ...over,
  });

  const CONFIDENCE_CASES: Array<[label: string, input: GetInEvidence, expected: string]> = [
    ["open door plus a fresh report", evidence(), "evidenced"],
    ["open door, nobody looked", evidence({ reportCount: 0, busynessSource: "typical-pattern" }), "pattern-only"],
    ["open door, a report count of zero on a report source", evidence({ reportCount: 0 }), "pattern-only"],
    ["THE PRODUCTION DEFECT: unknown hours, no reports", evidence({ openState: "unknown", reportCount: 0, busynessSource: "typical-pattern" }), "unknown"],
    ["unknown hours even with a report", evidence({ openState: "unknown" }), "unknown"],
    ["a closed door with a report", evidence({ openState: false }), "evidenced"],
  ];

  it.each(CONFIDENCE_CASES)("%s reads %s", (_label, input, expected) => {
    expect(getInConfidence(input)).toBe(expected);
  });
});

describe("locality: an area's radius is how far it reaches, not where a pub is", () => {
  it("REGRESSION: the Three Tuns is near Piccadilly & Soho, not in it", () => {
    const claim = venueAreaClaim(THREE_TUNS, LONDON_AREAS);
    expect(claim.area?.slug).toBe("piccadilly-soho");
    expect(claim.relation).toBe("nearby");
    expect(areaClaimLabel(claim)).toBe("Near Piccadilly & Soho");
    // The measurement behind the rule: 0.87 of the area's own 1.4 km radius.
    expect(claim.distanceKm).toBeGreaterThan(1.2);
    expect(claim.distanceKm).toBeLessThan(1.25);
  });

  it("keeps the pub in the same area's LIST, which is what routing asks", () => {
    // The claim got weaker; nothing about which page lists the pub moved.
    expect(nightAreaForPoint(THREE_TUNS.longitude, THREE_TUNS.latitude)?.slug).toBe(
      "piccadilly-soho",
    );
  });

  const DISC = [
    { slug: "test-area", name: "Test Area", centre: { lat: 51.5, lng: -0.1 }, radiusKm: 2 },
  ];

  it("splits the disc at the core fraction", () => {
    // Straight north, so the distance is a clean latitude offset.
    const kmPerDegree = 110.574;
    const at = (km: number) => ({ longitude: -0.1, latitude: 51.5 + km / kmPerDegree });
    expect(venueAreaClaim(at(1.0), DISC).relation).toBe("inside");
    expect(venueAreaClaim(at(2 * AREA_CORE_RADIUS_FRACTION - 0.02), DISC).relation).toBe("inside");
    expect(venueAreaClaim(at(2 * AREA_CORE_RADIUS_FRACTION + 0.02), DISC).relation).toBe("nearby");
    expect(venueAreaClaim(at(1.9), DISC).relation).toBe("nearby");
    expect(venueAreaClaim(at(2.5), DISC).relation).toBe("unplaced");
  });

  it("says nothing about a point it cannot place", () => {
    const claim = venueAreaClaim({ longitude: 0, latitude: 0 }, LONDON_AREAS);
    expect(claim.relation).toBe("unplaced");
    expect(claim.area).toBeNull();
    expect(areaClaimLabel(claim)).toBeNull();
  });
});

describe("the combinations, end to end", () => {
  const NOW = new Date("2026-09-06T18:00:00Z");
  const HOURS = { 0: [{ opens: "12:00", closes: "23:00" }] };

  /**
   * KNOWN, UNKNOWN, STALE and RESTRICTED over one table. "Stale" is a door
   * report older than the busyness freshness window: it is dropped, so the
   * answer falls back to the clock and may not claim what a live report would.
   * "Restricted" is a large group, which is a real reading about the room and
   * is honest whatever the door evidence says.
   */
  const CASES: Array<{
    label: string;
    groupSize: number;
    hours?: typeof HOURS;
    reports?: Array<{ level: "quiet" | "rammed"; reportedAt: string }>;
    fit: string;
    confidence: string;
  }> = [
    {
      label: "known hours, fresh report, small group",
      groupSize: 2,
      hours: HOURS,
      reports: [{ level: "quiet", reportedAt: "2026-09-06T17:30:00Z" }],
      fit: "likely",
      confidence: "evidenced",
    },
    {
      label: "known hours, STALE report, small group",
      groupSize: 2,
      hours: HOURS,
      reports: [{ level: "quiet", reportedAt: "2026-09-06T14:00:00Z" }],
      fit: "uncertain",
      confidence: "pattern-only",
    },
    {
      label: "known hours, no report, small group",
      groupSize: 2,
      hours: HOURS,
      fit: "uncertain",
      confidence: "pattern-only",
    },
    {
      label: "UNKNOWN hours, no report, small group",
      groupSize: 2,
      fit: "unknown",
      confidence: "unknown",
    },
    {
      label: "UNKNOWN hours, fresh report, small group",
      groupSize: 2,
      reports: [{ level: "quiet", reportedAt: "2026-09-06T17:30:00Z" }],
      fit: "unknown",
      confidence: "unknown",
    },
    {
      label: "RESTRICTED: a group of eight at a rammed room, unknown hours",
      groupSize: 8,
      reports: [{ level: "rammed", reportedAt: "2026-09-06T17:30:00Z" }],
      fit: "unlikely",
      confidence: "unknown",
    },
    {
      label: "RESTRICTED: a group of six, known hours, fresh report",
      groupSize: 6,
      hours: HOURS,
      reports: [{ level: "quiet", reportedAt: "2026-09-06T17:30:00Z" }],
      fit: "uncertain",
      confidence: "evidenced",
    },
  ];

  it.each(CASES)("$label answers $fit / $confidence", (testCase) => {
    const busyness = estimateBusyness({
      now: NOW,
      timeZone: "Europe/London",
      openingHours: testCase.hours,
      reports: testCase.reports,
    });
    const answer = canGroupGetIn({
      groupSize: testCase.groupSize,
      level: busyness.level,
      hasBookingLink: false,
      evidence: {
        openState: busyness.isOpen,
        reportCount: busyness.reportCount,
        busynessSource: busyness.source,
      },
      now: NOW,
      timeZone: "Europe/London",
    });
    expect(answer.fit).toBe(testCase.fit);
    expect(answer.confidence).toBe(testCase.confidence);
    if (answer.fit !== "likely") expect(answer.reason).not.toContain("should get in fine");
  });
});
