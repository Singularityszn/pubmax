import { describe, expect, it } from "vitest";

import {
  acceptedProposalFactSource,
  buildFactClaims,
  resolveClaims,
  type FactSource,
} from "@/lib/factClaims";
import { priceConfidence } from "@/lib/priceConfidence";
import { defined } from "@/__tests__/helpers/defined";

const NOW = Date.UTC(2026, 6, 20, 20, 0, 0);
const DAY = 86_400_000;
const FIELD = "price:venue-1:pint";

// Build one source at a value, defaulting the axes so a test can vary exactly
// the one dimension it is asserting about.
function src(value: number, over: Partial<FactSource<number>> = {}): FactSource<number> {
  return {
    authority: "community",
    value,
    observedAt: NOW,
    publisher: `pub-${Math.random()}`,
    confidence: 0.5,
    ...over,
  };
}

// A single-source claim for one value, so resolution ordering can be tested one
// axis at a time.
function claim(value: number, over: Partial<FactSource<number>> = {}) {
  return buildFactClaims(FIELD, [src(value, over)])[0];
}

describe("resolution ordering — authority > freshness > corroboration > confidence", () => {
  it("authority wins even against a fresher, corroborated, higher-confidence rival", () => {
    // Losing rival is better on EVERY lower axis; authority alone must decide.
    const official = claim(6.4, { authority: "official", observedAt: NOW - 300 * DAY, confidence: 0.1 });
    const community = defined(buildFactClaims(FIELD, [
      src(6.9, { authority: "community", observedAt: NOW, publisher: "a", confidence: 0.99 }),
      src(6.9, { authority: "scraped", observedAt: NOW, publisher: "b", confidence: 0.99 }),
    ])[0]);
    expect(community.verification).toBe("corroborated"); // rival is genuinely stronger below authority
    const res = resolveClaims([defined(community), defined(official)], { now: NOW, conflictWindowMs: 30 * DAY });
    expect(res?.winner.value).toBe(6.4);
    expect(res?.winner.authority).toBe("official");
  });

  it("at equal authority, freshness wins over corroboration and confidence", () => {
    const fresh = claim(6.5, { authority: "scraped", observedAt: NOW, confidence: 0.1 });
    const stale = defined(buildFactClaims(FIELD, [
      src(6.6, { authority: "scraped", observedAt: NOW - 5 * DAY, publisher: "a", confidence: 0.99 }),
      src(6.6, { authority: "community", observedAt: NOW - 5 * DAY, publisher: "b", confidence: 0.99 }),
    ])[0]);
    expect(stale.verification).toBe("corroborated");
    const res = resolveClaims([defined(stale), defined(fresh)], { now: NOW, conflictWindowMs: 30 * DAY });
    expect(res?.winner.value).toBe(6.5);
  });
});

describe("conflict-window behaviour", () => {
  it("flags a live conflict when a disagreeing claim is within the window", () => {
    const baseline = claim(6.4, { authority: "scraped", observedAt: 0, publisher: "dataset" });
    const fresh = claim(6.9, { authority: "community", observedAt: NOW - 2 * DAY });
    const res = resolveClaims([defined(baseline), defined(fresh)], { now: NOW, conflictWindowMs: 14 * DAY });
    expect(res?.winner.value).toBe(6.4); // scraped serves by authority
    expect(res?.conflict).not.toBeNull();
    expect(res?.conflict?.values).toEqual([6.4, 6.9]); // winner first, disagreeing exposed
  });
});

describe("adapter API stability — priceConfidence still answers { state, label }", () => {
  it("a price with no observation date still yields the fresh-look line", () => {
    const out = priceConfidence({}, NOW);
    expect(out.state).toBe("stale");
    expect(out.label).toBe("worth a fresh look");
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Operator rail bridge (Wayfinder 3.5): an accepted operator proposal folds in as
// an `operator` FactSource — additive, attributed, and RANK 0 so it can never
// silently outrank the observed corpus (renamed from the reserved operator-future
// slot #483, semantics unchanged).
// ─────────────────────────────────────────────────────────────────────────────
describe("acceptedProposalFactSource (operator materialisation)", () => {
  it("never outranks an observed present fact — surfaces as a conflict instead", () => {
    const scraped: FactSource<string> = {
      authority: "scraped",
      value: "17:00-23:00",
      observedAt: NOW - DAY,
      publisher: "dataset",
    };
    const operator = acceptedProposalFactSource({
      value: "17:00-01:00",
      acceptedAt: NOW,
      publisher: "operator:acct-1",
    });
    const claims = buildFactClaims("hours:venue-9", [scraped, operator]);
    const res = resolveClaims(claims, { now: NOW, conflictWindowMs: 14 * DAY });
    // Scraped (rank 2) still serves; the fresher operator claim is EXPOSED as a
    // live conflict, never a silent overwrite.
    expect(res?.winner.value).toBe("17:00-23:00");
    expect(res?.conflict?.values).toContain("17:00-01:00");
  });
});
