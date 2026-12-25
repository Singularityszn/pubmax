import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { seedCrawlState } from "@/lib/crawlSeed";
import { defaultPoiHiddenMobile } from "@/lib/poiToggleGroups";
import {
  MOBILE_MAP_SESSION_KEY,
  readMobileMapSession,
  withCityCameraAttitude,
  writeMobileMapSession,
} from "@/lib/mobileShell";

function memoryStorage(): Storage {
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

describe("mobile map session adapter", () => {
  beforeEach(() => {
    (globalThis as { window?: { localStorage: Storage } }).window = {
      localStorage: memoryStorage(),
    };
  });

  afterEach(() => {
    delete (globalThis as { window?: unknown }).window;
  });

  it("round-trips only the versioned safe map state", () => {
    const filters = seedCrawlState("").filters;
    const poiHidden = { ...defaultPoiHiddenMobile(), tube: false, park: false };
    writeMobileMapSession({
      cameraProvenance: { version: 1, source: "public-place" },
      viewport: { center: [-0.12, 51.51], zoom: 13, pitch: 28, bearing: -8 },
      filters,
      cityId: "london",
      nightArea: "shoreditch",
      selectedVenueId: "pub-1",
      poiHidden,
      openSheet: "venue",
    });
    const raw = window.localStorage.getItem(MOBILE_MAP_SESSION_KEY) ?? "";
    expect(raw).not.toContain("location");
    expect(readMobileMapSession()).toMatchObject({
      version: 1,
      cityId: "london",
      nightArea: "shoreditch",
      selectedVenueId: "pub-1",
      poiHidden,
      openSheet: "venue",
      filters,
    });
  });

  it("upgrades a session without layer choices and rejects a drifted shape", () => {
    const filters = seedCrawlState("").filters;
    const base = {
      version: 1,
      cityId: "london",
      filters,
      viewport: null,
      nightArea: null,
      selectedVenueId: null,
      openSheet: null,
    };
    // Pre-poiHidden session: restored with null, never discarded.
    window.localStorage.setItem(MOBILE_MAP_SESSION_KEY, JSON.stringify(base));
    expect(readMobileMapSession()).toMatchObject({ cityId: "london", poiHidden: null });
    // Drifted shapes fall back to null rather than restoring a partial map.
    for (const bad of [
      { tube: false },
      { ...defaultPoiHiddenMobile(), tube: "yes" },
      { ...defaultPoiHiddenMobile(), extra: true },
      [],
      "tube",
    ]) {
      window.localStorage.setItem(
        MOBILE_MAP_SESSION_KEY,
        JSON.stringify({ ...base, poiHidden: bad }),
      );
      expect(readMobileMapSession()?.poiHidden).toBeNull();
    }
  });

  it("upgrades a dead-flat saved viewport to the city's designed camera attitude", () => {
    const flat = { center: [-0.12, 51.52] as [number, number], zoom: 12, pitch: 0, bearing: 0 };
    const london = { pitch: 38, bearing: -8 };
    expect(withCityCameraAttitude(flat, london)).toEqual({ ...flat, pitch: 38, bearing: -8 });
    // A user's own rotation or tilt is intent, not artefact: preserved untouched.
    const rotated = { ...flat, bearing: 22 };
    expect(withCityCameraAttitude(rotated, london)).toBe(rotated);
    const tilted = { ...flat, pitch: 12 };
    expect(withCityCameraAttitude(tilted, london)).toBe(tilted);
    // A city designed flat stays flat.
    expect(withCityCameraAttitude(flat, { pitch: 0, bearing: 0 })).toBe(flat);
  });
});
