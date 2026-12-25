import { describe, expect, it } from "vitest";

import {
  resolveVisitedAt,
  toVisitReportDTO,
  validateVisitReport,
  type VisitReport,
} from "@/lib/visitReports";

const NOW = new Date("2026-07-21T20:00:00Z");

describe("londonEveningKey / resolveVisitedAt", () => {

  it("rejects a future night and an invalid date", () => {
    const marchNow = new Date("2026-03-10T12:00:00Z");
    expect(resolveVisitedAt("2099-01-01", NOW)).toBeNull();
    expect(resolveVisitedAt("2026-13-40", NOW)).toBeNull();
    expect(resolveVisitedAt("2026-02-29", marchNow)).toBeNull();
    expect(resolveVisitedAt("2026-02-30", marchNow)).toBeNull();
    expect(resolveVisitedAt("not-a-date", NOW)).toBeNull();
  });
});

describe("validateVisitReport", () => {
  it("requires a venue, a handle, and at least one signal", () => {
    expect(validateVisitReport({ handle: "sam", busyness: "steady" }, NOW).ok).toBe(false);
    expect(validateVisitReport({ venueId: "v1", busyness: "steady" }, NOW).ok).toBe(false);
    // No signal at all — a report of nothing is refused.
    const nothing = validateVisitReport({ venueId: "v1", handle: "sam" }, NOW);
    expect(nothing.ok).toBe(false);
  });
});

describe("toVisitReportDTO", () => {
  it("strips the moderation trail from a public read", () => {
    const report: VisitReport = {
      id: "r1",
      venueId: "v1",
      handle: "sam",
      visitedAt: "2026-07-20",
      busyness: "steady",
      noise: "easy-to-talk",
      seating: "plenty",
      serviceWait: "quick",
      note: "good one",
      status: "visible",
      createdAt: "2026-07-21T00:00:00.000Z",
      reportCount: 1,
      reportActors: ["hash-a"],
      reportReason: "spam",
      moderatorNote: "kept",
    };
    const dto = toVisitReportDTO(report) as Record<string, unknown>;
    expect(dto.handle).toBe("sam");
    expect(dto.reportCount).toBeUndefined();
    expect(dto.reportActors).toBeUndefined();
    expect(dto.reportReason).toBeUndefined();
    expect(dto.moderatorNote).toBeUndefined();
    expect(dto.status).toBeUndefined();
  });
});
