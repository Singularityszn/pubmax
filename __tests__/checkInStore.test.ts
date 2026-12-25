import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { NormalizedCheckInInput } from "@/lib/checkIn";
import { __resetMemoryCheckIns, checkInStore } from "@/lib/checkInStore";
import { __resetMemoryProfiles } from "@/lib/profileStore";

// Keyless env → selectStore returns the in-memory backend (vitest.setup strips
// SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY). This exercises the memory store.

function input(over: Partial<NormalizedCheckInInput> = {}): NormalizedCheckInInput {
  return {
    handle: "karan",
    areaSlug: "shoreditch",
    venueId: null,
    note: null,
    visibility: "friends",
    ...over,
  };
}

beforeEach(() => {
  __resetMemoryCheckIns();
  __resetMemoryProfiles();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("checkInStore (memory)", () => {
  it("filters by visibility for the area-public read", async () => {
    const store = checkInStore();
    await store.create(input({ handle: "karan", visibility: "friends" }));
    await store.create(input({ handle: "amy", visibility: "area" }));
    const areaRows = await store.listByVisibility("area");
    expect(areaRows.map((r) => r.handle)).toEqual(["amy"]);
    const friendRows = await store.listByVisibility("friends");
    expect(friendRows.map((r) => r.handle)).toEqual(["karan"]);
  });

  it("excludes rows past their two-hour expiry", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-18T20:00:00.000Z"));
    const store = checkInStore();
    await store.create(input({ handle: "karan" }));
    vi.setSystemTime(new Date("2026-07-18T22:01:00.000Z"));
    expect(await store.listByHandles(["karan"])).toEqual([]);
  });

  it("deleteForHandle removes every check-in a handle authored (cascade helper)", async () => {
    const store = checkInStore();
    await store.create(input({ handle: "karan" }));
    await store.create(input({ handle: "karan" }));
    await store.create(input({ handle: "amy" }));
    await store.deleteForHandle("karan");
    expect(await store.listByHandles(["karan"])).toEqual([]);
    expect(await store.listByHandles(["amy"])).toHaveLength(1);
  });
});
