import { afterEach, beforeEach, describe, expect, it } from "vitest";

// Morning re-entry marker: TTL + one-time + same-session-suppress logic
// (lib/morningReentry.ts). The pure gate (shouldShowMorningCard) is tested
// directly; the storage wrappers run against an in-memory window (Node env),
// the same idiom as __tests__/activePlan.test.ts.
import {
  MORNING_REENTRY_VERSION,
  isMorningCardShown,
  markMorningCardShown,
  parseCompletedNight,
  readPendingCompletedNight,
  recordCompletedNight,
  resetMorningReentry,
  type CompletedNight,
} from "@/lib/morningReentry";

const PLAN_ID = "11111111-2222-4333-8444-555555555555";
const NOW = 1_800_000_000_000;

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (k: string) => void map.delete(k),
    setItem: (k: string, v: string) => void map.set(k, String(v)),
  };
}

function installWindow(): void {
  const w = globalThis as { window?: unknown };
  w.window = {
    localStorage: makeMemoryStorage(),
    sessionStorage: makeMemoryStorage(),
    dispatchEvent: () => true,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
}

function night(completedAt: string, planId = PLAN_ID): CompletedNight {
  return { version: MORNING_REENTRY_VERSION, planId, title: "Soho three-pinter", completedAt };
}

beforeEach(() => {
  installWindow();
});

afterEach(() => {
  delete (globalThis as { window?: unknown }).window;
});

describe("parse / serialize", () => {
  it("rejects malformed / wrong-version / bad-id payloads", () => {
    expect(parseCompletedNight(null)).toBeNull();
    expect(parseCompletedNight("{not json")).toBeNull();
    expect(parseCompletedNight(JSON.stringify({ version: 2, planId: PLAN_ID, completedAt: new Date(NOW).toISOString() }))).toBeNull();
    expect(parseCompletedNight(JSON.stringify({ version: MORNING_REENTRY_VERSION, planId: "nope", completedAt: new Date(NOW).toISOString() }))).toBeNull();
    expect(parseCompletedNight(JSON.stringify({ version: MORNING_REENTRY_VERSION, planId: PLAN_ID, completedAt: "bad" }))).toBeNull();
  });
});

describe("record / read / one-time storage", () => {
  it("resetMorningReentry clears pending and per-plan shown state", () => {
    recordCompletedNight(night(new Date(NOW).toISOString()), { suppressThisSession: false });
    markMorningCardShown(PLAN_ID);
    resetMorningReentry(PLAN_ID);
    expect(readPendingCompletedNight()).toBeNull();
    expect(isMorningCardShown(PLAN_ID)).toBe(false);
  });
});
