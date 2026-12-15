import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ACTIVE_PLAN_KEY,
  clampStopIndex,
  cleanStopIndex,
  RECAP_GRACE_MS,
  dismissNightMode,
  isNightModeDismissed,
  isPlanActiveNow,
  isWithinRecapGrace,
  markActivePlan,
  markNightModeActiveFired,
  msUntilActivePlanEdge,
  parseActivePlan,
  readActivePlan,
  readOwnedActivePlan,
  restoreNightMode,
  serializeActivePlan,
  setActivePlanEndingPreview,
  setActivePlanPalContext,
  setActivePlanRole,
  setActivePlanStopIndex,
  writeActivePlan,
} from "@/lib/activePlan";
import { confirmedMeeting } from "@/lib/confirmedMeeting";
import { ACTIVE_PLAN_POST_MS, ACTIVE_PLAN_PRE_MS } from "@/lib/nightWindows";

const PLAN_ID = "6ab5ca40-836b-4970-9477-d1779fdd31ab";
const OTHER_ID = "11111111-2222-4333-8444-555555555555";
const START = "2026-07-16T18:00:00.000Z";

describe("the private meeting shortcut", () => {
  const now = Date.parse(START);
  const ref = { version: 1, id: PLAN_ID, ownerId: "member", stopIndex: 1, startTime: START } as const;
  const first = { position: 0, venueId: "venue-one", venueName: "First" };
  const second = { position: 1, venueId: "venue-two", venueName: "Second" };
  const plan = { id: PLAN_ID, title: "Private", startTime: START, createdAt: START, status: "ready", routeRevision: 2 };
  const body = { plan, stops: [second, first], crew: [] };

  it("uses the host’s first stop, then a recorded arrival on the current route", () => {
    expect(confirmedMeeting(ref, body, now)?.pub).toEqual(first);
    const active = { ...body, plan: { ...plan, status: "active" } };
    const action = { id: "arrival", type: "arrived", stopPosition: 1, createdAt: START, venueId: second.venueId };
    expect(confirmedMeeting(ref, { ...active, actions: [{ ...action, routeRevision: 1 }] }, now)).toBeNull();
    expect(confirmedMeeting(ref, { ...active, actions: [{ ...action, routeRevision: 2 }] }, now)?.pub).toEqual(second);
  });

  it("withholds private names on preview, draft, mismatch, completion and the exact end boundary", () => {
    for (const response of [
      null, { ...body, visibility: "preview" }, { ...body, stops: [null] },
      { ...body, plan: { ...plan, id: OTHER_ID } }, { ...body, plan: { ...plan, outcome: "anchor-only" } },
      ...["draft", "completed", "abandoned", "ending"].map((status) => ({ ...body, plan: { ...plan, status } })),
    ]) expect(confirmedMeeting(ref, response, now)).toBeNull();
    expect(confirmedMeeting(ref, body, now + ACTIVE_PLAN_POST_MS)).toBeNull();
    expect(confirmedMeeting(ref, body, now - ACTIVE_PLAN_PRE_MS - 1)).toBeNull();
    expect(confirmedMeeting({ ...ref, ownerId: null }, body, now)).toBeNull();
  });
});

type WindowLike = { localStorage: Storage; sessionStorage: Storage };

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
  const w = globalThis as { window?: WindowLike };
  w.window = { localStorage: makeMemoryStorage(), sessionStorage: makeMemoryStorage() };
  // The lib dispatches DOM events on write; stub so notify() never throws in node.
  (w.window as unknown as { dispatchEvent?: () => boolean }).dispatchEvent = () => true;
}

function clearWindow(): void {
  delete (globalThis as { window?: WindowLike }).window;
}

afterEach(() => {
  clearWindow();
  vi.restoreAllMocks();
});

describe("parseActivePlan", () => {
  it("round-trips a valid pointer through serialize", () => {
    const ref = { id: PLAN_ID, startTime: START, stopIndex: 2 };
    expect(parseActivePlan(serializeActivePlan(ref))).toMatchObject(ref);
  });

  it("rejects malformed json, non-plan ids, and bad start times", () => {
    expect(parseActivePlan(null)).toBeNull();
    expect(parseActivePlan("")).toBeNull();
    expect(parseActivePlan("{not json")).toBeNull();
    expect(parseActivePlan(JSON.stringify({ id: "nope", startTime: START }))).toBeNull();
    expect(parseActivePlan(JSON.stringify({ id: PLAN_ID, startTime: "not-a-date" }))).toBeNull();
    expect(parseActivePlan(JSON.stringify({ version: 2, id: PLAN_ID, startTime: START }))).toBeNull();
  });

  it("defaults a missing/invalid stopIndex to 0", () => {
    expect(parseActivePlan(JSON.stringify({ id: PLAN_ID, startTime: START }))?.stopIndex).toBe(0);
    expect(
      parseActivePlan(JSON.stringify({ id: PLAN_ID, startTime: START, stopIndex: -4 }))?.stopIndex,
    ).toBe(0);
  });
});

describe("cursor helpers", () => {
  it("cleanStopIndex floors to a non-negative integer", () => {
    expect(cleanStopIndex(3.9)).toBe(3);
    expect(cleanStopIndex(-1)).toBe(0);
    expect(cleanStopIndex("2")).toBe(2);
    expect(cleanStopIndex("x")).toBe(0);
  });

  it("clampStopIndex keeps the cursor inside the real stop list", () => {
    expect(clampStopIndex(0, 3)).toBe(0);
    expect(clampStopIndex(5, 3)).toBe(2);
    expect(clampStopIndex(1, 0)).toBe(0);
  });
});

describe("isPlanActiveNow", () => {
  const start = Date.parse(START);

  it("is inactive with no ref or unparseable start", () => {
    expect(isPlanActiveNow(null, start)).toBe(false);
    expect(isPlanActiveNow({ id: PLAN_ID, startTime: "bad", stopIndex: 0 }, start)).toBe(false);
  });

  it("is active within the [start-PRE, start+POST] window and not outside it", () => {
    const ref = { id: PLAN_ID, startTime: START, stopIndex: 0 };
    expect(isPlanActiveNow(ref, start)).toBe(true);
    expect(isPlanActiveNow(ref, start - ACTIVE_PLAN_PRE_MS + 1)).toBe(true);
    expect(isPlanActiveNow(ref, start + ACTIVE_PLAN_POST_MS - 1)).toBe(true);
    expect(isPlanActiveNow(ref, start - ACTIVE_PLAN_PRE_MS - 1)).toBe(false);
    expect(isPlanActiveNow(ref, start + ACTIVE_PLAN_POST_MS + 1)).toBe(false);
  });
});

describe("msUntilActivePlanEdge", () => {
  const start = Date.parse(START);
  const ref = { id: PLAN_ID, startTime: START, stopIndex: 0 };

  it("counts to the window opening, then to its close, then stops", () => {
    expect(msUntilActivePlanEdge(ref, start - ACTIVE_PLAN_PRE_MS - 60_000)).toBe(60_000);
    expect(msUntilActivePlanEdge(ref, start)).toBe(ACTIVE_PLAN_POST_MS);
    expect(msUntilActivePlanEdge(ref, start + ACTIVE_PLAN_POST_MS)).toBe(0);
    expect(msUntilActivePlanEdge(ref, start + ACTIVE_PLAN_POST_MS + 1)).toBeNull();
  });

  it("has no edge with no ref or an unparseable start", () => {
    expect(msUntilActivePlanEdge(null, start)).toBeNull();
    expect(msUntilActivePlanEdge({ id: PLAN_ID, startTime: "bad", stopIndex: 0 }, start)).toBeNull();
  });
});

describe("storage round-trip", () => {
  beforeEach(() => installWindow());

  it("reads null when unset and writes/reads a pointer", () => {
    expect(readActivePlan()).toBeNull();
    writeActivePlan({ id: PLAN_ID, startTime: START, stopIndex: 1 });
    expect(readActivePlan()).toMatchObject({ version: 1, id: PLAN_ID, startTime: START, stopIndex: 1, role: null, endingPreview: null, palContext: null });
    expect(window.localStorage.getItem(ACTIVE_PLAN_KEY)).toContain(PLAN_ID);
  });

  it("ignores invalid writes", () => {
    writeActivePlan({ id: "nope", startTime: START, stopIndex: 0 });
    expect(readActivePlan()).toBeNull();
  });

  it("markActivePlan resets stopIndex for a new plan but preserves it on revisit", () => {
    const now = Date.parse(START); // both plans share START → both active
    markActivePlan(PLAN_ID, START, now);
    setActivePlanStopIndex(2);
    expect(readActivePlan()?.stopIndex).toBe(2);
    markActivePlan(PLAN_ID, START, now); // same plan → keep the walked cursor
    expect(readActivePlan()?.stopIndex).toBe(2);
    markActivePlan(OTHER_ID, START, now); // new plan (also active) → reset + replace
    expect(readActivePlan()).toMatchObject({ version: 1, id: OTHER_ID, startTime: START, stopIndex: 0 });
  });

  it("restores safe role, ending preview, and Pal identity without storing authority", () => {
    markActivePlan(PLAN_ID, START);
    setActivePlanRole(PLAN_ID, "guest");
    setActivePlanEndingPreview(PLAN_ID, "get_home");
    setActivePlanPalContext({ id: "pal-1", name: "Miso" });
    expect(readActivePlan()).toMatchObject({ role: "guest", endingPreview: "get_home", palContext: { id: "pal-1", name: "Miso" } });
    const raw = window.localStorage.getItem(ACTIVE_PLAN_KEY) ?? "";
    expect(raw).not.toContain("token");
    expect(raw).not.toContain("location");
    expect(raw).not.toContain("voice");
  });

  it("markActivePlan does not evict a live plan for an inactive page view (#7)", () => {
    const now = Date.parse(START);
    // A is on tonight.
    markActivePlan(PLAN_ID, START, now);
    expect(readActivePlan()?.id).toBe(PLAN_ID);
    // Opening B, whose night is days away, must NOT overwrite the live pointer.
    const future = "2026-07-30T18:00:00.000Z";
    markActivePlan(OTHER_ID, future, now);
    expect(readActivePlan()?.id).toBe(PLAN_ID);
    // But if the stored plan is no longer active, B is free to take over.
    const later = Date.parse(future);
    markActivePlan(OTHER_ID, future, later);
    expect(readActivePlan()?.id).toBe(OTHER_ID);
  });

  it("returns null on SSR (no window)", () => {
    clearWindow();
    expect(readActivePlan()).toBeNull();
    writeActivePlan({ id: PLAN_ID, startTime: START, stopIndex: 0 });
    expect(readActivePlan()).toBeNull();
  });
});

describe("dismissal (session-scoped, per plan)", () => {
  beforeEach(() => installWindow());

  it("dismiss/restore toggles per plan id", () => {
    expect(isNightModeDismissed(PLAN_ID)).toBe(false);
    dismissNightMode(PLAN_ID);
    expect(isNightModeDismissed(PLAN_ID)).toBe(true);
    expect(isNightModeDismissed(OTHER_ID)).toBe(false); // isolated per plan
    restoreNightMode(PLAN_ID);
    expect(isNightModeDismissed(PLAN_ID)).toBe(false);
  });

  it("ignores non-plan ids and never throws on blocked storage", () => {
    expect(isNightModeDismissed("nope")).toBe(false);
    vi.spyOn(window.sessionStorage, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(() => dismissNightMode(PLAN_ID)).not.toThrow();
  });
});

describe("markNightModeActiveFired (session dedupe, #4)", () => {
  beforeEach(() => installWindow());

  it("fires once per plan per session across remounts and A→B→A switches", () => {
    expect(markNightModeActiveFired(PLAN_ID)).toBe(true);
    expect(markNightModeActiveFired(PLAN_ID)).toBe(false); // remount / reopen
    expect(markNightModeActiveFired(OTHER_ID)).toBe(true); // different plan
    expect(markNightModeActiveFired(PLAN_ID)).toBe(false); // A again → still deduped
  });

  it("ignores non-plan ids", () => {
    expect(markNightModeActiveFired("nope")).toBe(false);
  });

  it("falls back to in-memory dedupe when sessionStorage throws", () => {
    vi.spyOn(window.sessionStorage, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    // A fresh id the in-memory set hasn't seen this run.
    const id = "22222222-3333-4444-8555-666666666666";
    expect(markNightModeActiveFired(id)).toBe(true);
    expect(markNightModeActiveFired(id)).toBe(false);
  });

  it("syncs to in-memory on successful storage write; prevents refire if storage later fails", () => {
    const id = "33333333-4444-5555-8666-777777777777";
    // First call succeeds in both storage and memory.
    expect(markNightModeActiveFired(id)).toBe(true);
    expect(markNightModeActiveFired(id)).toBe(false);
    // Now simulate storage failure on subsequent checks (e.g., becoming restricted).
    vi.spyOn(window.sessionStorage, "getItem").mockImplementation(() => {
      throw new Error("storage restricted");
    });
    // The in-memory Set should still have it, preventing a refire.
    expect(markNightModeActiveFired(id)).toBe(false);
  });
});

describe("isWithinRecapGrace", () => {
  const completedAt = "2026-07-16T23:30:00.000Z";
  const at = Date.parse(completedAt);

  it("treats absent or unparseable timestamps as outside the window", () => {
    expect(isWithinRecapGrace(null, at)).toBe(false);
    expect(isWithinRecapGrace(undefined, at)).toBe(false);
    expect(isWithinRecapGrace("not-a-date", at)).toBe(false);
  });

  it("holds the card from the completion instant through the grace period", () => {
    expect(isWithinRecapGrace(completedAt, at)).toBe(true);
    expect(isWithinRecapGrace(completedAt, at + 1)).toBe(true);
    expect(isWithinRecapGrace(completedAt, at + RECAP_GRACE_MS)).toBe(true);
  });

  it("retires the card before the ending and after grace expires", () => {
    expect(isWithinRecapGrace(completedAt, at - 1)).toBe(false);
    expect(isWithinRecapGrace(completedAt, at + RECAP_GRACE_MS + 1)).toBe(false);
  });
});

describe("F12 activation ownership", () => {
  beforeEach(installWindow);

  it("preserves the activation owner through serialization and Pal context writes", () => {
    markActivePlan(PLAN_ID, START, Date.parse(START), "account-a");
    setActivePlanStopIndex(4);
    setActivePlanPalContext({ id: "pal-a", name: "Robin" }, "account-a");
    setActivePlanPalContext({ id: "pal-b", name: "Pip" }, "account-b");
    setActivePlanPalContext(null, "account-b");
    expect(readOwnedActivePlan("account-a")).toMatchObject({ ownerId: "account-a", stopIndex: 4, palContext: { id: "pal-a", name: "Robin" } });
    expect(readOwnedActivePlan("account-b")).toBeNull();
    expect(readOwnedActivePlan(null)).toBeNull();
    markActivePlan(PLAN_ID, START, Date.parse(START), "account-b");
    expect(readOwnedActivePlan("account-b")).toMatchObject({ ownerId: "account-b", stopIndex: 0, palContext: null });
    expect(readOwnedActivePlan("account-a")).toBeNull();
  });

  it("does not adopt legacy or anonymous device plans into a signed-in account", () => {
    markActivePlan(PLAN_ID, START, Date.parse(START));
    setActivePlanPalContext({ id: "pal-a", name: "Robin" }, "account-a");
    expect(readOwnedActivePlan("account-a")).toBeNull();
    expect(readActivePlan()?.palContext).toBeNull();
    expect(readOwnedActivePlan(null)?.id).toBe(PLAN_ID);
  });
});
