import { afterEach, describe, expect, it, vi } from "vitest";

// Hermetic: the keyless default (ORS_API_KEY stripped in vitest.setup.ts) is the
// documented path; key-present behaviour is proven with an explicit apiKey +
// injected fetch, never a live network call.

import {
  fetchWalkLeg,
  ORS_FOOT_WALKING_URL,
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

describe("fetchWalkLeg", () => {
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
    expect(JSON.parse(init.body)).toEqual({ coordinates: [A, B], options: { avoid_features: ["ferries"] } });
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
});
