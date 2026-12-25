import { beforeEach, describe, expect, it, vi } from "vitest";

const idb = vi.hoisted(() => new Map<string, unknown>());
vi.mock("@/lib/offlineCache", () => ({
  offlineCache: {
    get: async (key: string) => idb.get(key) ?? null,
    set: async (key: string, value: unknown) => {
      idb.set(key, value);
      return true;
    },
  },
}));

import {
  createMapResumeWriter,
  isCurrentMapResumeRefresh,
  readMapResume,
  readMapResumeSync,
  clearMapResumeCamera,
  scheduleMapResumeWrite,
} from "@/lib/mapResume";
import { offlineCache } from "@/lib/offlineCache";
import { createMapCameraOwnership } from "@/lib/mapCameraProvenance";
import type { Venue } from "@/lib/venues";

function storage(): Storage {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
    removeItem: (key) => void values.delete(key),
    clear: () => values.clear(),
    key: (index) => [...values.keys()][index] ?? null,
    get length() {
      return values.size;
    },
  };
}

const value = {
  cityId: "london" as const,
  viewport: { center: [-0.12, 51.52] as [number, number], zoom: 15, pitch: 38, bearing: -8 },
  rows: [{ id: "venue-1", name: "Test pub", lat: 51.52, lng: -0.12, borough: "Camden", cheapestPrice: 5 }],
};

function cameraFor(viewport: typeof value.viewport) {
  const owner = createMapCameraOwnership();
  owner.beginPublicPlace(viewport.center, viewport.zoom);
  owner.settle(viewport);
  return owner.capture(viewport)!;
}

// A resident pin whose name read is counted, so a test sees each compaction.
function countedPin(reads: { count: number }): Venue {
  const pin = { id: "venue-1", latitude: 51.52, longitude: -0.12, primaryBorough: "Camden", cheapestPrice: 5 };
  Object.defineProperty(pin, "name", {
    enumerable: true,
    get: () => {
      reads.count += 1;
      return "Test pub";
    },
  });
  return pin as unknown as Venue;
}

describe("map resume", () => {
  beforeEach(async () => {
    await readMapResume("london", 1_000);
    idb.clear();
  });

  it.each([false, true])("removes closed identities from a saved map while retaining its camera and open rows (all closed: %s)", async (allClosed) => {
    const store = storage();
    createMapResumeWriter(store)("london", value.viewport, [countedPin({ count: 0 })], 1_000, cameraFor(value.viewport));
    await readMapResume("london", 1_000);
    const rows = [
      ...(allClosed ? [] : value.rows),
      ...["venue-1fabngq", "venue-osm-w65382138", "venue-uk-w65382138"].map((id) => ({
        ...value.rows[0], id, name: "The Kentish Drovers", cheapestPrice: 2.43,
      })),
    ];
    const text = JSON.stringify({ version: 2, cityId: "london", savedAt: 1_000, rows });
    store.setItem("map-resume:v2:london:rows", text);
    idb.set("map-resume:v2:london:rows", text);
    const expected = {
      viewport: value.viewport,
      cameraProvenance: { version: 1, source: "public-place" },
      rows: allClosed ? [] : value.rows,
    };
    expect(readMapResumeSync("london", 1_000, store)).toMatchObject(expected);
    expect(await readMapResume("london", 1_000)).toMatchObject(expected);
    expect(store.getItem("map-resume:v2:london:rows")).toBe(text);
    expect(idb.get("map-resume:v2:london:rows")).toBe(text);
  });

  it("allows resume refresh after unavailable live loading", () => {
    expect(isCurrentMapResumeRefresh("pending", false, 4, 4)).toBe(true);
    expect(isCurrentMapResumeRefresh("unavailable", false, 4, 4)).toBe(true);
    expect(isCurrentMapResumeRefresh("unavailable", true, 4, 4)).toBe(false);
    expect(isCurrentMapResumeRefresh("ready", true, 4, 4)).toBe(false);
    expect(isCurrentMapResumeRefresh("pending", false, 5, 4)).toBe(false);
  });

  it("writes the rows again when the resident pins change", () => {
    const store = storage();
    const setItem = vi.spyOn(store, "setItem");
    const reads = { count: 0 };
    const write = createMapResumeWriter(store);
    write("london", value.viewport, [countedPin(reads)], 1_000, cameraFor(value.viewport));
    expect(write("london", value.viewport, [countedPin(reads)], 2_000, cameraFor(value.viewport))).toBe(true);
    expect(reads.count).toBe(2);
    expect(setItem).toHaveBeenCalledTimes(4);
    expect(readMapResumeSync("london", 2_000, store)?.savedAt).toBe(2_000);
  });

  it("stores IndexedDB as the same text and reads it back", async () => {
    createMapResumeWriter(storage())("london", value.viewport, [countedPin({ count: 0 })], 1_000, cameraFor(value.viewport));
    await vi.waitFor(() => expect(typeof idb.get("map-resume:v2:london:view")).toBe("string"));
    expect(typeof idb.get("map-resume:v2:london:rows")).toBe("string");
    expect(await readMapResume("london", 1_000)).toEqual({ ...value, cameraProvenance: { version: 1, source: "public-place" }, version: 2, savedAt: 1_000 });
  });

  it("waits for idle time, and cancels a write the next move replaces", () => {
    const idle: Array<() => void> = [];
    const cancelIdleCallback = vi.fn();
    const requestIdleCallback = vi.fn((callback: IdleRequestCallback) => {
      idle.push(() => callback({ didTimeout: false, timeRemaining: () => 50 }));
      return idle.length;
    });
    const timing = { requestIdleCallback, cancelIdleCallback, setTimeout: vi.fn(), clearTimeout: vi.fn() };
    const write = vi.fn();

    const cancel = scheduleMapResumeWrite(write, timing);
    expect(requestIdleCallback).toHaveBeenCalledWith(expect.any(Function), { timeout: 2_000 });
    expect(write).not.toHaveBeenCalled();
    cancel();
    expect(cancelIdleCallback).toHaveBeenCalledWith(1);
    idle[0]?.();
    expect(write).not.toHaveBeenCalled();
    expect(timing.setTimeout).not.toHaveBeenCalled();
  });
});

describe("camera privacy in resume storage", () => {
  beforeEach(async () => {
    await readMapResume("london", 1_000);
    idb.clear();
  });

  it("keeps legacy venue rows while erasing an unmarked synchronous camera", () => {
    const store = storage();
    store.setItem("map-resume:v2:london:view", JSON.stringify({
      version: 2, cityId: "london", savedAt: 1_000, viewport: value.viewport,
    }));
    const rows = JSON.stringify({ version: 2, cityId: "london", savedAt: 1_000, rows: value.rows });
    store.setItem("map-resume:v2:london:rows", rows);
    expect(readMapResumeSync("london", 1_000, store)).toMatchObject({ viewport: null, rows: value.rows });
    expect(store.getItem("map-resume:v2:london:view")).toBeNull();
    expect(store.getItem("map-resume:v2:london:rows")).toBe(rows);
  });

  it("retains rows without persisting an automatic location camera", async () => {
    const store = storage();
    createMapResumeWriter(store)("london", value.viewport, [countedPin({ count: 0 })], 1_000);
    expect(store.getItem("map-resume:v2:london:view")).toBeNull();
    expect(readMapResumeSync("london", 1_000, store)).toMatchObject({ viewport: null, rows: value.rows });
    await vi.waitFor(() => expect(idb.get("map-resume:v2:london:rows")).toContain('"venue-1"'));
    expect(idb.get("map-resume:v2:london:view")).toBeNull();
  });
  it("erases a camera whose asynchronous write finishes after location revokes it", async () => {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    let started = false;
    const set = vi.spyOn(offlineCache, "set").mockImplementation(async (key, payload) => {
      if (key === "map-resume:v2:london:view" && payload !== null) {
        started = true;
        await pending;
      }
      idb.set(key, payload);
      return true;
    });
    try {
      const owner = createMapCameraOwnership();
      owner.beginPublicPlace(value.viewport.center, value.viewport.zoom);
      owner.settle(value.viewport);
      const store = storage();
      createMapResumeWriter(store)("london", value.viewport, [countedPin({ count: 0 })], 1_000, owner.capture(value.viewport));
      await vi.waitFor(() => expect(started).toBe(true));
      owner.invalidate();
      clearMapResumeCamera("london", store);
      release();
      await vi.waitFor(() => expect(idb.get("map-resume:v2:london:view")).toBeNull());
      expect(store.getItem("map-resume:v2:london:view")).toBeNull();
    } finally {
      release();
      set.mockRestore();
    }
  });
});

describe("an old listing in a saved snapshot", () => {
  it("keeps its price when the snapshot is read", () => {
    const store = storage();
    const saved = Date.parse("2026-11-20T12:00:00.000Z");
    const pin = { id: "venue-old", name: "Old Listing Arms", latitude: 51.52, longitude: -0.12, primaryBorough: "Camden",
      cheapestPrice: 5.85, priceSource: "Guinndex", priceObservedAt: "2026-05-23" } as unknown as Venue;
    createMapResumeWriter(store)("london", value.viewport, [pin], saved, cameraFor(value.viewport));
    const later = Date.parse("2026-11-23T12:00:00.000Z");
    const row = readMapResumeSync("london", later, store)?.rows[0];
    expect(row).toMatchObject({ cheapestPrice: 5.85, priceSource: "Guinndex" });
  });
});
