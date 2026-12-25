
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { clearSurfaceCache, loadSurfaceJson } from "@/lib/surfaceDataCache";

// TWO SURFACES ASKING ONE QUESTION ARE ONE REQUEST.
//
// A venue sheet mounts several readers at once, and two of them read the same
// URL: `/api/whats-on?window=tonight&limit=60` (the map lane and the venue
// chips) and `/api/citymcp/places?q=...` (the place strip and the buzz card).
// Both are `no-store`, so each duplicate was a second function invocation and a
// second round trip for an answer already on its way.

beforeEach(() => {
  clearSurfaceCache();
});

afterEach(() => {
  vi.restoreAllMocks();
});

function deferredFetch(body: unknown) {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const fetchImpl = vi.fn(async () => {
    await gate;
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  });
  return { fetchImpl, release: () => release() };
}

describe("loadSurfaceJson shares a read that is already in flight", () => {
  it("one caller aborting does not take the answer away from the other", async () => {
    const { fetchImpl, release } = deferredFetch({ rows: [1] });
    const controller = new AbortController();
    const applied: string[] = [];
    const leaving = loadSurfaceJson<{ rows: number[] }>(
      "/api/whats-on?window=tonight&limit=60",
      { fetchImpl: fetchImpl as unknown as typeof fetch, signal: controller.signal },
      () => {
        applied.push("leaving");
      },
    );
    const staying = loadSurfaceJson<{ rows: number[] }>(
      "/api/whats-on?window=tonight&limit=60",
      { fetchImpl: fetchImpl as unknown as typeof fetch },
      () => {
        applied.push("staying");
      },
    );
    await Promise.resolve();
    await Promise.resolve();
    controller.abort();
    release();
    await leaving;
    expect(await staying).toBe("network");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(applied).toEqual(["staying"]);
  });
});
