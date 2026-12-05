import { describe, expect, it } from "vitest";

import {
  NATIVE_FIRST_RUN_HANDOFF_MAX_AGE_MS,
  clearNativeFirstRunHandoff,
  consumeNativeFirstRunHandoff,
  issueNativeFirstRunHandoff,
  shouldRouteNativeFirstRun,
} from "@/lib/nativeFirstRun";

function makeMemoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => { values.delete(key); },
    setItem: (key, value) => { values.set(key, value); },
  };
}

describe("shouldRouteNativeFirstRun", () => {
  it("opens without onboarding on a fresh native launch", () => {
    expect(shouldRouteNativeFirstRun({ isNative: true, alreadyRouted: false })).toBe(false);
  });

  it("resumes a started journey only in the native shell before completion", () => {
    const state = { isNative: true, alreadyRouted: false, inProgress: true };
    expect(shouldRouteNativeFirstRun(state)).toBe(true);
    expect(shouldRouteNativeFirstRun({ ...state, isNative: false })).toBe(false);
    expect(shouldRouteNativeFirstRun({ ...state, alreadyRouted: true })).toBe(false);
  });
});

describe("native first-run eligibility handoff", () => {
  it("is native-only, one-time and fresh", () => {
    const storage = makeMemoryStorage();
    issueNativeFirstRunHandoff(storage, 1_000);
    expect(consumeNativeFirstRunHandoff(false, storage, 1_001)).toBe(false);
    expect(storage.length).toBe(0);

    issueNativeFirstRunHandoff(storage, 2_000);
    expect(consumeNativeFirstRunHandoff(true, storage, 2_001)).toBe(true);
    expect(consumeNativeFirstRunHandoff(true, storage, 2_002)).toBe(false);
  });

  it("rejects expired, future and cleared handoffs", () => {
    const storage = makeMemoryStorage();
    issueNativeFirstRunHandoff(storage, 1_000);
    expect(
      consumeNativeFirstRunHandoff(
        true,
        storage,
        1_000 + NATIVE_FIRST_RUN_HANDOFF_MAX_AGE_MS + 1,
      ),
    ).toBe(false);

    issueNativeFirstRunHandoff(storage, 5_000);
    expect(consumeNativeFirstRunHandoff(true, storage, 4_999)).toBe(false);

    issueNativeFirstRunHandoff(storage, 7_000);
    clearNativeFirstRunHandoff(storage);
    expect(consumeNativeFirstRunHandoff(true, storage, 7_001)).toBe(false);
  });
});
