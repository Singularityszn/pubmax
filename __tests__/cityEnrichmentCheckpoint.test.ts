// The retry policy on its own: no provider, no clock.

import { describe, expect, it } from "vitest";

import {
  MAX_DEFERRED_VENUES,
  MAX_TERMINAL_VENUES,
  MAX_VENUE_ATTEMPTS,
  VENUE_RETRY_BACKOFF_MS,
  VENUE_RETRY_JITTER_RATIO,
  backoffMsForAttempts,
  jitteredBackoffMs,
  recordVenueFailure,
  recordVenueSuccess,
  requeueTerminalVenues,
  runLevelFailure,
  venueRetryDue,
  type CityEnrichmentCheckpoint,
} from "@/lib/cityEnrichmentCheckpoint";
import { defined } from "@/__tests__/helpers/defined";

const NOW = Date.parse("2026-09-05T03:15:13.000Z");

function fresh(): CityEnrichmentCheckpoint {
  return { deferred: [], terminal: [], updatedAt: new Date(NOW).toISOString() };
}

describe("bounded retries", () => {
  it("backs a venue off further with every attempt", () => {
    expect(backoffMsForAttempts(1)).toBe(VENUE_RETRY_BACKOFF_MS[0]);
    expect(backoffMsForAttempts(2)).toBe(VENUE_RETRY_BACKOFF_MS[1]);
    // Past the table it holds at the longest step rather than growing for ever.
    expect(backoffMsForAttempts(99)).toBe(VENUE_RETRY_BACKOFF_MS.at(-1));
  });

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

  it("owes a retry we cannot date sooner rather than never", () => {
    expect(
      venueRetryDue(
        { osmId: "x", attempts: 1, lastError: "", firstFailedAt: "", retryAfter: "not-a-date" },
        NOW,
      ),
    ).toBe(true);
  });

  it("drops a venue from the retry queue the moment it answers", () => {
    const deferred = recordVenueFailure(fresh(), { osmId: "node/1", error: "503", now: NOW })
      .checkpoint;
    expect(recordVenueSuccess(deferred, { osmId: "node/1", now: NOW }).deferred).toEqual([]);
  });

  it("bounds both lists so one row can never grow without limit", () => {
    let checkpoint = fresh();
    for (let index = 0; index < MAX_DEFERRED_VENUES + 25; index += 1) {
      checkpoint = recordVenueFailure(checkpoint, {
        osmId: `node/${index}`,
        error: "503",
        now: NOW,
      }).checkpoint;
    }
    expect(checkpoint.deferred.length).toBeLessThanOrEqual(MAX_DEFERRED_VENUES);
    expect(checkpoint.terminal.length).toBeLessThanOrEqual(MAX_TERMINAL_VENUES);
  });
});

describe("the retry path a refusal is recorded with", () => {
  it("puts a refused venue back, due immediately", () => {
    let checkpoint = fresh();
    for (let attempt = 0; attempt < MAX_VENUE_ATTEMPTS; attempt += 1) {
      checkpoint = recordVenueFailure(checkpoint, { osmId: "node/1", error: "503", now: NOW })
        .checkpoint;
    }
    const moved = requeueTerminalVenues(checkpoint, { now: NOW });
    expect(moved.requeued).toEqual(["node/1"]);
    expect(moved.checkpoint.terminal).toEqual([]);
    expect(venueRetryDue(defined(moved.checkpoint.deferred[0]), NOW)).toBe(true);
    // Its attempts start again, so the requeue is a real second chance.
    expect(defined(moved.checkpoint.deferred[0]).attempts).toBe(0);
  });

  it("moves only the venues it was asked for", () => {
    let checkpoint = fresh();
    for (const osmId of ["node/1", "node/2"]) {
      for (let attempt = 0; attempt < MAX_VENUE_ATTEMPTS; attempt += 1) {
        checkpoint = recordVenueFailure(checkpoint, { osmId, error: "503", now: NOW }).checkpoint;
      }
    }
    const moved = requeueTerminalVenues(checkpoint, { now: NOW, osmIds: ["node/2"] });
    expect(moved.requeued).toEqual(["node/2"]);
    expect(moved.checkpoint.terminal.map((entry) => entry.osmId)).toEqual(["node/1"]);
  });
});

describe("what counts as a failure about us", () => {
  it("never spends a venue's attempts on an exhausted budget or an abort", () => {
    expect(
      runLevelFailure(
        Object.assign(new Error("cap"), { code: "SEARCH_GATEWAY_BUDGET_EXHAUSTED" }),
      ),
    ).toBe(true);
    expect(runLevelFailure(Object.assign(new Error("stop"), { name: "AbortError" }))).toBe(true);
    // A timeout or a 5xx is a venue we asked about and could not read.
    expect(runLevelFailure(new Error("Search request timed out after 12000ms."))).toBe(false);
    expect(runLevelFailure(new Error("Tavily search failed (503)."))).toBe(false);
  });
});

describe("jitter", () => {
  it("spreads the venues one failed batch deferred at the same instant", () => {
    // The production shape: three venues fail inside one run, so every
    // `firstFailedAt` and every backoff base is identical. Without jitter they
    // share one `retryAfter` to the millisecond, come due together and are
    // re-asked together against whatever was still down.
    let checkpoint = fresh();
    for (const osmId of ["node/1001", "node/1002", "node/1003"]) {
      checkpoint = recordVenueFailure(checkpoint, { osmId, error: "timeout", now: NOW }).checkpoint;
    }
    const dueTimes = checkpoint.deferred.map((entry) => Date.parse(entry.retryAfter));
    expect(new Set(dueTimes).size).toBe(dueTimes.length);
  });

  it("only ever takes time OFF the step, so no venue waits longer than the table says", () => {
    const base = backoffMsForAttempts(1);
    const floor = base * (1 - VENUE_RETRY_JITTER_RATIO);
    for (let index = 0; index < 200; index += 1) {
      const jittered = jitteredBackoffMs(`node/${index}`, 1);
      expect(jittered).toBeLessThanOrEqual(base);
      expect(jittered).toBeGreaterThanOrEqual(Math.floor(floor));
    }
  });

  it("is reproducible, because a retry time nobody can replay is one nobody can debug", () => {
    expect(jitteredBackoffMs("node/1001", 2)).toBe(jitteredBackoffMs("node/1001", 2));
    // And it is really applied: at least one venue sits inside the band
    // rather than on its ceiling, or the spread above proves nothing.
    const offCeiling = ["node/1001", "node/1002", "node/1003"].filter(
      (osmId) => jitteredBackoffMs(osmId, 1) < backoffMsForAttempts(1),
    );
    expect(offCeiling.length).toBeGreaterThan(0);
  });
});
