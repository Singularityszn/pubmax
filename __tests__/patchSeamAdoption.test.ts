import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { loadWhatsOnTonight } from "@/components/map/useWhatsOnTonight";
import {
  NIGHT_PATCHES,
  readRememberedArea,
  writeRememberedArea,
} from "@/lib/nightPatches";
import { orderPicksNear, type TonightPickDto } from "@/lib/todayBrief";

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

function pick(id: string, lat: number | null, lng: number | null): TonightPickDto {
  return {
    id,
    title: id,
    placeName: id,
    kind: "quiz",
    kindLabel: "Quiz",
    sourceLabel: "Org",
    href: null,
    external: false,
    priceGbp: null,
    lat,
    lng,
  };
}

describe("orderPicksNear (Today picks continuity)", () => {
  const brixtonish = pick("brixton", 51.4627, -0.1145);
  const sohoish = pick("soho", 51.5136, -0.1365);
  const unlocated = pick("unlocated", null, null);

  it("leads with the pick nearest the point; unlocated picks keep their order at the tail", () => {
    const ordered = orderPicksNear(
      [brixtonish, unlocated, sohoish],
      { lat: soho.lat, lng: soho.lng },
    );
    expect(ordered.map((p) => p.id)).toEqual(["soho", "brixton", "unlocated"]);
  });

  it("no point: same array content in the same order (zero regression)", () => {
    const input = [brixtonish, unlocated, sohoish];
    expect(orderPicksNear(input, null).map((p) => p.id)).toEqual([
      "brixton",
      "unlocated",
      "soho",
    ]);
  });

  it("reorders, never drops or invents: same ids, same count", () => {
    const input = [brixtonish, unlocated, sohoish];
    const ordered = orderPicksNear(input, { lat: 51.4627, lng: -0.1145 });
    expect([...ordered].sort((a, b) => a.id.localeCompare(b.id))).toEqual(
      [...input].sort((a, b) => a.id.localeCompare(b.id)),
    );
  });
});

// Node test environment: install a window + in-memory Storage.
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

describe("remembered map area", () => {
  beforeEach(() => {
    (globalThis as { window?: { localStorage: Storage } }).window = {
      localStorage: makeMemoryStorage(),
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
