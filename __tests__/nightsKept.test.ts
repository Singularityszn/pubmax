import { afterEach, describe, expect, it, vi } from "vitest";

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
