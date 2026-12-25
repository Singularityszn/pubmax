import { describe, expect, it } from "vitest";

import { LONDON_BOROUGH_CLASSIFIER_VERSION } from "@/lib/londonBoroughPoint.mjs";
import type { PintIndexObservation, PintIndexSnapshot } from "@/lib/pintIndex";
import { diagnosePintIndex } from "@/lib/pintIndexDiagnostics";

function observation(index: number, observedAt = "2026-11-10T12:00:00.000Z"): PintIndexObservation {
  return {
    venueId: `pub-${index}`, pubName: `Pub ${index}`, boroughCode: "islington",
    boroughName: "Islington", pricePence: 550, observedAt, sourceId: "menu",
  };
}

function snapshot(observations: PintIndexObservation[]): PintIndexSnapshot {
  return {
    schemaVersion: 1,
    snapshotId: "diagnostic-test",
    status: observations.length ? "published" : "empty",
    generatedAt: "2026-12-01T12:00:00.000Z",
    observationWindow: observations.length ? {
      start: "2026-10-01T00:00:00.000Z", end: "2026-11-30T23:59:59.999Z",
    } : null,
    classification: {
      version: LONDON_BOROUGH_CLASSIFIER_VERSION, method: "point_in_polygon",
      sourceArtifact: "data/london_boroughs_simplified.json", licence: "OGL v3",
    },
    sources: [{
      id: "menu", kind: "official_publisher", publisher: "Test pub",
      publisherType: "pub", sourceUrl: "https://example.com/menu",
      officialDomain: "example.com", licence: null,
    }],
    observations,
    excluded: [],
  };
}

describe("public Pint Index diagnostics", () => {
  it("reports the one missing pub at 19 and admits 20 in the same borough and month", () => {
    const rows = Array.from({ length: 19 }, (_, index) => observation(index));
    const below = diagnosePintIndex(snapshot(rows));
    expect(below.admitted).toBe(false);
    expect(below.groups).toEqual([expect.objectContaining({
      month: "2026-11", boroughCode: "islington", distinctPubCount: 19,
      missingDistinctPubs: 1, meetsFloor: false,
    })]);
    const met = diagnosePintIndex(snapshot([...rows, observation(19)]));
    expect(met.admitted).toBe(true);
    expect(met.groups[0]).toMatchObject({ distinctPubCount: 20, missingDistinctPubs: 0 });
  });

  it("reports an invalid date without treating the remaining rows as an admitted snapshot", () => {
    const report = diagnosePintIndex(snapshot([observation(1, "unknown"), observation(2)]));
    expect(report.status).toBe("invalid");
    expect(report.admitted).toBeNull();
    expect(report.validObservationCount).toBeNull();
    expect(report.groups).toEqual([]);
    expect(report.records).toEqual([
      { index: 0, venueId: "pub-1", status: "rejected", reasons: ["observation 0 observedAt must be an ISO date"] },
      { index: 1, venueId: "pub-2", status: "blocked", reasons: [] },
    ]);
  });
});
