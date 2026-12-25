// The retry policy on its own: no provider, no clock.

import { describe, expect, it } from "vitest";

import {
  MAX_VENUE_ATTEMPTS,
  VENUE_RETRY_BACKOFF_MS,
  recordVenueFailure,
  venueRetryDue,
  type CityEnrichmentCheckpoint,
} from "@/lib/cityEnrichmentCheckpoint";
import { defined } from "@/__tests__/helpers/defined";

const NOW = Date.parse("2026-09-05T03:15:13.000Z");

function fresh(): CityEnrichmentCheckpoint {
  return { deferred: [], terminal: [], updatedAt: new Date(NOW).toISOString() };
}

describe("bounded retries", () => {
  it("refuses a venue after the attempt cap and never spends another query on it", () => {
    let checkpoint = fresh();
    let outcome: "deferred" | "terminal" = "deferred";
    for (let attempt = 1; attempt <= MAX_VENUE_ATTEMPTS; attempt += 1) {
      const record = recordVenueFailure(checkpoint, { osmId: "node/1", error: "503", now: NOW });
      checkpoint = record.checkpoint;
      outcome = record.outcome;
    }
    expect(outcome).toBe("terminal");
    expect(checkpoint.deferred).toHaveLength(0);
    expect(checkpoint.terminal).toEqual([
      expect.objectContaining({ osmId: "node/1", attempts: MAX_VENUE_ATTEMPTS }),
    ]);
  });

  it("holds a deferred venue back until its backoff has passed", () => {
    const deferred = recordVenueFailure(fresh(), { osmId: "node/1", error: "503", now: NOW })
      .checkpoint;
    expect(venueRetryDue(defined(deferred.deferred[0]), NOW)).toBe(false);
    expect(venueRetryDue(defined(deferred.deferred[0]), NOW + VENUE_RETRY_BACKOFF_MS[0] + 1)).toBe(true);
  });
});
