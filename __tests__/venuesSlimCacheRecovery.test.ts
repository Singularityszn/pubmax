import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const offlineGet = vi.hoisted(() => vi.fn(async () => null as unknown));
const offlineSet = vi.hoisted(() => vi.fn(async () => true));

vi.mock("@/lib/offlineCache", () => ({
  offlineCache: {
    get: offlineGet,
    set: offlineSet,
  },
}));

const ROW = {
  id: "venue-cache-retry",
  name: "Retry Arms",
  lat: 51.5,
  lng: -0.1,
  cheapestPrice: null,
  borough: "Camden",
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

beforeEach(() => {
  offlineGet.mockReset();
  offlineSet.mockReset();
  offlineGet.mockResolvedValue(null);
  offlineSet.mockResolvedValue(true);
});

describe("slim venue cache recovery", () => {
  it("paints stale old-worker bytes from the revisioned London monolith without mirroring them", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_SW_VERSION", "target");
    vi.resetModules();
    const staleResponse = {
      ok: true,
      json: async () => ({ revision: "previous", rows: [ROW] }),
    };
    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce(staleResponse)
      .mockResolvedValueOnce(staleResponse);
    vi.stubGlobal("fetch", fetchSpy);
    const { loadSlimVenues } = await import("@/lib/venuesSlim");

    // One file cannot be mixed with itself, so a skew that survives the
    // cache-bypassed read paints the previous deploy's pins, never none.
    await expect(loadSlimVenues()).resolves.toEqual([ROW]);

    const path = "/data/venues_slim.json?v=target";
    expect(fetchSpy).toHaveBeenNthCalledWith(1, path, expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(fetchSpy).toHaveBeenNthCalledWith(2, path, expect.objectContaining({ cache: "no-store", signal: expect.any(AbortSignal) }));
    expect(offlineGet).toHaveBeenCalledWith(`venues_slim:v2:${path}`);
    expect(offlineSet).not.toHaveBeenCalled();
  });

  it("accepts and mirrors a matching revision from a direct city monolith", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_SW_VERSION", "target");
    vi.resetModules();
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ revision: "target", rows: [ROW] }),
    });
    vi.stubGlobal("fetch", fetchSpy);
    const { loadSlimVenuesForCityResult } = await import("@/lib/venuesSlim");

    await expect(loadSlimVenuesForCityResult("manchester")).resolves.toEqual({
      rows: [ROW],
      status: "ready",
    });

    const path = "/data/cities/manchester/venues_slim.json?v=target";
    expect(fetchSpy).toHaveBeenCalledOnce();
    expect(fetchSpy).toHaveBeenCalledWith(path, expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(offlineSet).toHaveBeenCalledWith(`venues_slim:v2:${path}`, {
      revision: "target",
      rows: [ROW],
    });
  });
});
