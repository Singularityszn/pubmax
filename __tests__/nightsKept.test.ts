import { afterEach, describe, expect, it, vi } from "vitest";

import { markStopVisited, readProgress, startCrawl } from "@/lib/crawlCompletion";
import {
  DEVICE_ACCOUNT_OWNER_KEY,
  bindDeviceAccountOwner, deviceNightsAreSomebodyElses,
  releaseDeviceAccountOwner,
} from "@/lib/deviceAccountIdentity";
import { readNightsKept, recordNightKept, type NightsKeptStorage } from "@/lib/nightsKept";

function memoryStorage(): NightsKeptStorage {
  const items = new Map<string, string>();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => {
      items.set(key, value);
    },
  };
}

describe("recordNightKept", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("records the night a plan was completed, not the day the app reopens", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2027-01-01T10:00:00Z"));
    const storage = memoryStorage();

    const record = recordNightKept("plan-new-years-eve", storage, new Date("2026-12-31T23:00:00Z"));

    expect(record.days).toEqual(["2026-12-31"]);
    expect(readNightsKept(storage).days).toEqual(["2026-12-31"]);
  });
});

describe("the nights and crawls on a shared device", () => {
  function deviceStorage(): Storage {
    const items = new Map<string, string>();
    return {
      get length() {
        return items.size;
      },
      key: (index) => [...items.keys()][index] ?? null,
      getItem: (key) => items.get(key) ?? null,
      setItem: (key, value) => void items.set(key, value),
      removeItem: (key) => void items.delete(key),
      clear: () => items.clear(),
    };
  }

  it.each([
    { name: "leave when an account signs out", from: "user-a", to: null, stays: false },
    { name: "leave when another account takes over", from: "user-a", to: "user-b", stays: false },
    { name: "stay when the same account comes back", from: "user-a", to: "user-a", stays: true },
    { name: "stay for a guest", from: null, to: null, stays: true },
    { name: "stay when a guest signs in", from: null, to: "user-a", stays: true },
  ])("$name", ({ from, to, stays }) => {
    const device = deviceStorage();
    if (from) device.setItem(DEVICE_ACCOUNT_OWNER_KEY, from);
    recordNightKept("plan-a", device, new Date("2027-01-01T21:00:00Z"));
    startCrawl("soho", ["venue-1"], device);
    markStopVisited("soho", "venue-1", device);

    if (to) bindDeviceAccountOwner(to, device);
    else releaseDeviceAccountOwner(device);

    expect(readNightsKept(device).days).toEqual(stays ? ["2027-01-01"] : []);
    expect(Object.keys(readProgress(device).crawls)).toEqual(stays ? ["soho"] : []);
  });

  it("are somebody else's when the owner's session ended by itself", () => {
    const device = deviceStorage();
    expect(deviceNightsAreSomebodyElses(device, null)).toBe(false);
    bindDeviceAccountOwner("user-a", device);
    expect(deviceNightsAreSomebodyElses(device, null)).toBe(true);
    expect(deviceNightsAreSomebodyElses(device, "user-a")).toBe(false);
  });
});
