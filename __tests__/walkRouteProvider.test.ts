import { afterEach, describe, expect, it, vi } from "vitest";

// Hermetic: the keyless default (ORS_API_KEY stripped in vitest.setup.ts) is the
// documented path; key-present behaviour is proven with an explicit apiKey +
// injected fetch, never a live network call.

import {
  fetchWalkLeg,
  ORS_FOOT_WALKING_URL,
  orsApiKey,
  requestWalkLeg,
  type WalkRouteFetch,
} from "@/lib/walkRouteProvider";
import type { LngLat } from "@/lib/walkRoute";
import { defined } from "@/__tests__/helpers/defined";

const A: LngLat = [-0.1005, 51.5136];
const B: LngLat = [-0.0975, 51.5142];

function orsResponse(coordinates: number[][]) {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      type: "FeatureCollection",
      features: [{ type: "Feature", geometry: { type: "LineString", coordinates } }],
    }),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("orsApiKey", () => {
  it("is null by default (keyless) and trims a stubbed key", () => {
    expect(orsApiKey()).toBeNull();
    vi.stubEnv("ORS_API_KEY", "  ork_secret  ");
    expect(orsApiKey()).toBe("ork_secret");
    vi.stubEnv("ORS_API_KEY", "   ");
    expect(orsApiKey()).toBeNull();
  });
});

describe("fetchWalkLeg", () => {
  it("returns null WITHOUT fetching when there is no key", async () => {
    const doFetch = vi.fn<WalkRouteFetch>();
    expect(await fetchWalkLeg(A, B, { apiKey: null, doFetch })).toBeNull();
    expect(doFetch).not.toHaveBeenCalled();
  });

  it("routes the leg through ORS and returns the pavement geometry", async () => {
    const routed = [
      [-0.1005, 51.5136],
      [-0.099, 51.5139],
      [-0.0975, 51.5142],
    ];
    const doFetch = vi.fn<WalkRouteFetch>().mockResolvedValue(orsResponse(routed));
    const result = await fetchWalkLeg(A, B, { apiKey: "ork_secret", doFetch });
    expect(result).toEqual(routed);
    expect(doFetch).toHaveBeenCalledTimes(1);
    const [url, init] = defined(doFetch.mock.calls[0]);
    expect(url).toBe(ORS_FOOT_WALKING_URL);
    expect(init.method).toBe("POST");
    expect(init.headers.Authorization).toBe("ork_secret");
    expect(JSON.parse(init.body)).toEqual({ coordinates: [A, B] });
  });

  it("tolerates ORS elevation as a third coordinate element", async () => {
    const doFetch = vi.fn<WalkRouteFetch>().mockResolvedValue(
      orsResponse([
        [-0.1005, 51.5136, 12],
        [-0.0975, 51.5142, 14],
      ]),
    );
    expect(await fetchWalkLeg(A, B, { apiKey: "k", doFetch })).toEqual([A, B]);
  });

  it("reports a provider refusal without exposing coordinates, credentials, or its body", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const doFetch = vi.fn<WalkRouteFetch>().mockResolvedValue({
      ok: false, status: 403, json: async () => ({ error: "ork_private" }),
    });
    expect(await fetchWalkLeg(A, B, { apiKey: "ork_private", doFetch })).toBeNull();
    const lines = logged.mock.calls.map(([line]) => String(line)).join("\n");
    expect(lines).toContain('"event":"walk_route.provider_failed"');
    expect(lines).toContain('"status":403');
    for (const value of ["ork_private", "51.5136", "-0.1005"]) expect(lines).not.toContain(value);
  });

  it("does not send an already-cancelled provider request", async () => {
    const doFetch = vi.fn<WalkRouteFetch>().mockResolvedValue(orsResponse([A, B]));
    const controller = new AbortController();
    controller.abort();
    expect(await fetchWalkLeg(A, B, { apiKey: "k", doFetch, signal: controller.signal })).toBeNull();
    expect(doFetch).not.toHaveBeenCalled();
  });

  it.each([[400, false], [404, false], [429, false], [500, true], [503, true]])(
    "falls back to null on HTTP %i and marks it retryable: %s",
    async (status, retryable) => {
      const doFetch = vi.fn<WalkRouteFetch>().mockResolvedValue({ ok: false, status, json: async () => ({}) });
      expect(await requestWalkLeg(A, B, { apiKey: "k", doFetch })).toEqual({ route: null, retryable });
    },
  );

  it("falls back to null on a malformed payload without a retry", async () => {
    const doFetch = vi
      .fn<WalkRouteFetch>()
      .mockResolvedValue({ ok: true, status: 200, json: async () => ({ features: [] }) });
    expect(await requestWalkLeg(A, B, { apiKey: "k", doFetch })).toEqual({ route: null, retryable: false });
  });

  it("falls back to a retryable null when the fetch throws (network error)", async () => {
    const doFetch = vi.fn<WalkRouteFetch>().mockRejectedValue(new Error("boom"));
    expect(await requestWalkLeg(A, B, { apiKey: "k", doFetch })).toEqual({ route: null, retryable: true });
  });

  it("degrades to null when the ORS call outruns the per-call timeout", async () => {
    // A fetch that never resolves on its own — it only settles when the
    // deadline aborts its signal. A tiny timeoutMs proves the bound fires
    // without a real 4s wait.
    const doFetch = vi.fn<WalkRouteFetch>((_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () =>
          reject(new DOMException("aborted", "AbortError")),
        );
      }),
    );
    expect(await requestWalkLeg(A, B, { apiKey: "k", doFetch, timeoutMs: 5 })).toEqual({ route: null, retryable: true });
    expect(doFetch).toHaveBeenCalledTimes(1);
    // The signal handed to fetch is the bounded deadline signal, and it aborted.
    expect(defined(doFetch.mock.calls[0])[1].signal?.aborted).toBe(true);
  });

  it("aborts the leg when the caller's own signal is already aborted", async () => {
    const doFetch = vi.fn<WalkRouteFetch>((_url, init) =>
      new Promise((_resolve, reject) => {
        if (init.signal?.aborted) reject(new DOMException("aborted", "AbortError"));
        init.signal?.addEventListener("abort", () =>
          reject(new DOMException("aborted", "AbortError")),
        );
      }),
    );
    const controller = new AbortController();
    controller.abort();
    expect(
      await fetchWalkLeg(A, B, { apiKey: "k", doFetch, signal: controller.signal }),
    ).toBeNull();
  });
});
