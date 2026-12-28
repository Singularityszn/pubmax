import * as fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";

import { check } from "./support";

// CLASS: limits and budgets. A limiter admits what a sliding window admits. A
// refused action costs no allowance, and an outage does not shrink the
// allowance of a reader.

const durable = vi.hoisted(() => ({ configured: false }));

vi.mock("@/lib/supabase", async (original) => ({
  ...(await original<typeof import("@/lib/supabase")>()),
  isSupabaseConfigured: () => durable.configured,
  checkRateLimitDurableDetailed: async () => ({ verdict: null, reason: "error" }),
}));
vi.mock("@/lib/log", async (original) => ({ ...(await original<typeof import("@/lib/log")>()), log: () => undefined }));

/** The reference: a hit is admitted when fewer than `limit` admitted hits are inside the window. */
function slidingWindow(limit: number, windowMs: number) {
  let admitted: number[] = [];
  return (now: number): boolean => {
    admitted = admitted.filter((at) => now - at < windowMs);
    if (admitted.length >= limit) return false;
    admitted.push(now);
    return true;
  };
}

let run = 0;
const freshKey = (name: string) => `history-${name}-${process.pid}-${(run += 1)}`;
const HOUR = 3_600_000;

afterEach(() => {
  durable.configured = false;
  vi.useRealTimers();
});

describe("history: limits and budgets", () => {
  it("a limiter admits what a sliding window admits, and a refused hit costs nothing", async () => {
    const { isRateLimited } = await import("@/lib/pintDrops");
    const gaps = fc.array(fc.integer({ min: 0, max: 400 }), { minLength: 1, maxLength: 40, size: "max" });
    await check(fc.property(fc.integer({ min: 1, max: 4 }), gaps, (limit, steps) => {
      const key = freshKey("hits");
      const admits = slidingWindow(limit, 1000);
      let now = 1_800_000_000_000;
      for (const step of steps) {
        now += step;
        expect(!isRateLimited(key, now, limit, 1000), `hit at +${now - 1_800_000_000_000} ms`).toBe(admits(now));
      }
    }));
  });

  it("a round is charged only for the lines that were allowed", async () => {
    const { chargeRoundPriceLines, ROUND_PRICE_ACTOR_LIMIT } = await import("@/lib/roundPriceBudget");
    const rounds = fc.array(
      fc.record({ afterMinutes: fc.integer({ min: 0, max: 45 }), lines: fc.integer({ min: 1, max: 10 }) }),
      { minLength: 2, maxLength: 12, size: "max" },
    );
    vi.useFakeTimers({ toFake: ["Date"] });
    await check(fc.asyncProperty(rounds, async (turns) => {
      const actor = freshKey("round");
      const admits = slidingWindow(ROUND_PRICE_ACTOR_LIMIT, HOUR);
      let now = 1_800_000_000_000;
      for (const [turn, { afterMinutes, lines }] of turns.entries()) {
        now += afterMinutes * 60_000;
        vi.setSystemTime(now);
        const charges = Array.from({ length: lines }, (_, lineIndex) => ({ clientRef: `ref-${turn}`, spendId: `spend-${turn}`, lineIndex }));
        let fits = true;
        for (let line = 0; line < lines && fits; line += 1) fits = admits(now);
        const verdict = await chargeRoundPriceLines(actor, actor, charges);
        expect(verdict.allowed, `round ${turn} of ${lines} lines`).toBe(fits);
      }
    }));
  });

  it("an outage of the shared limiter leaves a reader its own allowance", async () => {
    const { isLimited } = await import("@/lib/pintDrops");
    durable.configured = true;
    await check(fc.asyncProperty(fc.integer({ min: 4, max: 12 }), fc.integer({ min: 1, max: 6 }), async (limit, extra) => {
      const key = freshKey("read");
      let admitted = 0;
      for (let hit = 0; hit < limit + extra; hit += 1) {
        if (!(await isLimited(key, key, limit, HOUR, { read: true }))) admitted += 1;
      }
      expect(admitted).toBe(limit);
    }), 200);
  });
});
