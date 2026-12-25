import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { memoryStorage } from "@/__tests__/helpers/memoryStorage";
import { loadWhatsOnTonight } from "@/components/map/useWhatsOnTonight";
import {
  NIGHT_PATCHES,
  readRememberedArea,
  writeRememberedArea,
} from "@/lib/nightPatches";
import { nearestWeatherArea } from "@/lib/todayBrief";

const soho = NIGHT_PATCHES[0];

describe("loadWhatsOnTonight near param", () => {
  const okResponse = {
    ok: true,
    status: 200,
    json: async () => ({ rows: [], asOf: null, servedAt: new Date(Date.now()).toISOString() }),
  } as unknown as Response;

  it("coarsens a viewer point before appending near=lat,lng", async () => {
    let url = "";
    await loadWhatsOnTonight({
      near: { lat: 51.51361234, lng: -0.1365789 },
      fetchImpl: async (input) => {
        url = String(input);
        return okResponse;
      },
    });
    expect(url).toBe("/api/whats-on?window=tonight&limit=60&near=51.514,-0.137");
  });

  it("omits near entirely when absent — the pre-seam request, byte for byte", async () => {
    let url = "";
    await loadWhatsOnTonight({
      fetchImpl: async (input) => {
        url = String(input);
        return okResponse;
      },
    });
    expect(url).toBe("/api/whats-on?window=tonight&limit=60");
  });

  it("refuses a non-finite point rather than sending junk", async () => {
    let url = "";
    await loadWhatsOnTonight({
      near: { lat: Number.NaN, lng: -0.1 },
      fetchImpl: async (input) => {
        url = String(input);
        return okResponse;
      },
    });
    expect(url).toBe("/api/whats-on?window=tonight&limit=60");
  });
});

describe("nearestWeatherArea", () => {
  it("reads the forecast of the modelled area nearest the patch", () => {
    expect(nearestWeatherArea("soho")).toBe("piccadilly-soho");
    expect(nearestWeatherArea("clapham")).toBe("clapham");
  });
});

// Node test environment: install a window + in-memory Storage.

describe("remembered map area", () => {
  beforeEach(() => {
    (globalThis as { window?: { localStorage: Storage } }).window = {
      localStorage: memoryStorage(),
    };
  });

  afterEach(() => {
    delete (globalThis as { window?: unknown }).window;
  });

  it("ignores damaged storage", () => {
    window.localStorage.setItem("pubmax:nightPatch:v1", "{not json");
    expect(readRememberedArea()).toBeNull();
  });

  it("reads back the patch written by the map", () => {
    writeRememberedArea({ kind: "patch", id: soho.id });
    expect(readRememberedArea()).toMatchObject({ kind: "patch", id: soho.id });
  });
});
