import { describe, expect, it, vi } from "vitest";

import {
  parsePriceEvidenceMissionResponse,
  readPriceEvidenceMissionWithDeadline,
  type PriceEvidenceMissionRead,
  type PriceEvidenceMissionRequest,
} from "@/lib/priceEvidenceMissionClient";

describe("parsePriceEvidenceMissionResponse", () => {
  it("accepts a ready DTO without a price or handle", () => {
    expect(parsePriceEvidenceMissionResponse({
      status: "ready",
      mission: {
        venueId: "venue-a",
        reason: "provisional",
        drinkCategory: "beer",
        observedAt: 1,
      },
    })).toEqual({
      status: "ready",
      mission: {
        venueId: "venue-a",
        reason: "provisional",
        drinkCategory: "beer",
        observedAt: 1,
      },
    });
  });
});

describe("readPriceEvidenceMissionWithDeadline", () => {
  function pending(): {
    request: PriceEvidenceMissionRequest;
    resolve: (read: PriceEvidenceMissionRead) => void;
    reject: (error: Error) => void;
    aborted: () => boolean;
  } {
    const controller = new AbortController();
    let resolve!: (read: PriceEvidenceMissionRead) => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<PriceEvidenceMissionRead>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return {
      request: {
        promise,
        signal: controller.signal,
        abort: () => controller.abort(),
      },
      resolve,
      reject,
      aborted: () => controller.signal.aborted,
    };
  }

  const READY: PriceEvidenceMissionRead = {
    status: "ready",
    mission: {
      venueId: "venue-a",
      reason: "provisional",
      drinkCategory: "wine",
    },
  };

  it("keeps a mission that landed before the deadline, and never fires after it", async () => {
    vi.useFakeTimers();
    try {
      const source = pending();
      const read = readPriceEvidenceMissionWithDeadline(source.request, 2000);

      vi.advanceTimersByTime(300);
      source.resolve(READY);
      await expect(read.settled).resolves.toEqual({ outcome: "read", read: READY });

      // The deadline is dropped the moment the read answers, so nothing is
      // left pending to reopen a settled question.
      expect(vi.getTimerCount()).toBe(0);

      // The regression: an uncleared 2 s timer used to overwrite the landed
      // mission with a degraded null two seconds after it painted.
      vi.advanceTimersByTime(5000);
      await vi.advanceTimersByTimeAsync(0);
      await expect(read.settled).resolves.toEqual({ outcome: "read", read: READY });
      expect(source.aborted()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
