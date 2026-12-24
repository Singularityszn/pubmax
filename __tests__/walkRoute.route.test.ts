import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Hermetic route tests. The keyless default (ORS_API_KEY stripped in
// vitest.setup.ts) exercises the straight-line fallback with no network; the
// key-present path stubs the ORS provider so a routed line is proven without a
// live call. The cache uses the process-memory backend (isSupabaseConfigured is
// false under the test baseline), reset between tests.

import { __resetPintDrops } from "@/lib/pintDrops";
import { __resetWalkRouteStore, walkRouteStore } from "@/lib/walkRouteStore";
import { encodeStops, legCacheKey, WALK_ROUTE_RATE_LIMIT, type LngLat, type WalkLegDistance } from "@/lib/walkRoute";

// The route module runs assertServerEnv() at import scope (the house pattern).
// On Vercel vitest reads as production without test-scoped Supabase vars, so the
// import would throw — mock it to a no-op, exactly like every sibling route test
// (see __tests__/opsFreeze.test.ts). Pin the supabase seam to unconfigured so
// walkRouteStore() selects the process-memory backend the cache tests rely on.
vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));
vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return { ...actual, isSupabaseConfigured: () => false, requiresSupabaseStore: () => false };
});

const requestWalkLeg = vi.hoisted(() => vi.fn());
const orsApiKey = vi.hoisted(() => vi.fn<() => string | null>(() => null));

vi.mock("@/lib/walkRouteProvider", () => ({
  requestWalkLeg,
  orsApiKey,
}));

const routed = (coordinates: LngLat[]) => ({ route: { coordinates, durationSeconds: null }, retryable: false });
const failed = (retryable = true) => ({ route: null, retryable });

// Stub the global daily ORS budget so the route's budget contract (consume only
// on a real provider call; over budget ⇒ straight) is proven deterministically
// without exercising the durable limiter's arithmetic. The budget module's own
// logic is unit-tested in __tests__/walkRouteBudget.test.ts. Defaults to "budget
// remains" so every pre-existing test behaves exactly as before.
const reserveOrsBudget = vi.hoisted(() => vi.fn<() => Promise<{ commit: () => boolean; release: () => Promise<boolean> } | null>>(() => Promise.resolve({ commit: () => true, release: async () => true })));

vi.mock("@/lib/walkRouteBudget", () => ({ reserveOrsBudget }));

import { GET, POST } from "@/app/api/walk-route/route";
import { defined } from "@/__tests__/helpers/defined";

const A: LngLat = [-0.1005, 51.5136];
const B: LngLat = [-0.0975, 51.5142];
const C: LngLat = [-0.0951, 51.5155];

function get(stops: LngLat[] | string): Promise<Response> {
  const raw = typeof stops === "string" ? stops : encodeStops(stops);
  return GET(new Request(`https://pubmaxxing.com/api/walk-route?stops=${encodeURIComponent(raw)}`));
}

async function body(res: Response) {
  return (await res.json()) as {
    line: GeoJSON.FeatureCollection;
    source: "ors" | "straight";
    legs: WalkLegDistance[];
  };
}

beforeEach(() => {
  __resetWalkRouteStore();
  // The route now carries the house per-client rate limiter (in-memory under the
  // unconfigured-supabase test baseline); reset its window so each test starts
  // from a clean budget.
  __resetPintDrops();
  requestWalkLeg.mockReset();
  orsApiKey.mockReset();
  orsApiKey.mockReturnValue(null);
  reserveOrsBudget.mockReset();
  reserveOrsBudget.mockResolvedValue({ commit: () => true, release: async () => true });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("GET /api/walk-route", () => {
  it("returns an empty line for fewer than two stops", async () => {
    const res = await get([A]);
    expect(res.status).toBe(200);
    const { line, source } = await body(res);
    expect(line.features).toEqual([]);
    expect(source).toBe("straight");
  });

  it("keyless: draws the straight line and never calls ORS", async () => {
    const res = await get([A, B, C]);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const { line, source } = await body(res);
    expect(source).toBe("straight");
    expect(defined(line.features[0]).properties).toEqual({ source: "straight" });
    expect((defined(line.features[0]).geometry as GeoJSON.LineString).coordinates).toEqual([A, B, C]);
    expect(requestWalkLeg).not.toHaveBeenCalled();
  });

  it("key present: routes each leg through ORS and returns a solid ors line", async () => {
    orsApiKey.mockReturnValue("ork_secret");
    requestWalkLeg.mockImplementation(async (from: LngLat, to: LngLat) => routed([
      from,
      [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2] as LngLat,
      to,
    ]));
    const res = await get([A, B, C]);
    expect(res.headers.get("cache-control")).toBe("public, max-age=0, s-maxage=3600, stale-while-revalidate=86400");
    const { line, source } = await body(res);
    expect(source).toBe("ors");
    expect(requestWalkLeg).toHaveBeenCalledTimes(2);
    // Two 3-point legs stitched (shared vertices B dropped once) => 5 points.
    expect((defined(line.features[0]).geometry as GeoJSON.LineString).coordinates).toHaveLength(5);
  });

  it("keeps the approximate line when the daily budget service is unavailable", async () => {
    orsApiKey.mockReturnValue("ork_secret");
    reserveOrsBudget.mockRejectedValue(new Error("budget unavailable"));
    const response = await get([A, B]);
    expect(response.status).toBe(200);
    expect(await body(response)).toMatchObject({ source: "straight" });
    expect(requestWalkLeg).not.toHaveBeenCalled();
  });

  it("does not spend provider quota for an already cancelled request", async () => {
    orsApiKey.mockReturnValue("ork_secret");
    const controller = new AbortController();
    controller.abort();
    const response = await GET(new Request(`https://pubmaxxing.com/api/walk-route?stops=${encodeURIComponent(encodeStops([A, B]))}`, { signal: controller.signal }));
    expect(await body(response)).toMatchObject({ source: "straight" });
    expect(reserveOrsBudget).not.toHaveBeenCalled();
    expect(requestWalkLeg).not.toHaveBeenCalled();
  });

  it("passes cancellation to a pending provider request", async () => {
    orsApiKey.mockReturnValue("ork_secret");
    const controller = new AbortController();
    requestWalkLeg.mockImplementation(async (_from: LngLat, _to: LngLat, options: { signal: AbortSignal }) => {
      controller.abort();
      expect(options.signal.aborted).toBe(true);
      return failed(false);
    });
    const response = await GET(new Request(`https://pubmaxxing.com/api/walk-route?stops=${encodeURIComponent(encodeStops([A, B]))}`, { signal: controller.signal }));
    expect(await body(response)).toMatchObject({ source: "straight" });
    expect(requestWalkLeg).toHaveBeenCalledTimes(1);
  });

  it("serves a cached leg without re-calling ORS", async () => {
    orsApiKey.mockReturnValue("ork_secret");
    requestWalkLeg.mockResolvedValue(routed([A, B]));
    await get([A, B]);
    expect(requestWalkLeg).toHaveBeenCalledTimes(1);
    requestWalkLeg.mockClear();
    const res = await get([A, B]);
    const { source } = await body(res);
    expect(source).toBe("ors");
    expect(requestWalkLeg).not.toHaveBeenCalled();
  });

  it("retries a failed leg before replacing it with a straight line", async () => {
    orsApiKey.mockReturnValue("ork_secret");
    const bend: LngLat = [-0.098, 51.516];
    requestWalkLeg.mockResolvedValueOnce(failed()).mockResolvedValueOnce(routed([A, bend, B]));

    const { line, source } = await body(await get([A, B]));

    expect(source).toBe("ors");
    expect(defined(line.features[0]).geometry).toEqual({
      type: "LineString", coordinates: [A, bend, B],
    });
    expect(reserveOrsBudget).toHaveBeenCalledTimes(2);
  });

  it("does not retry or spend more budget on a leg the provider refuses", async () => {
    orsApiKey.mockReturnValue("ork_secret");
    requestWalkLeg.mockResolvedValue(failed(false));

    expect(await body(await get([A, B]))).toMatchObject({ source: "straight" });
    expect(requestWalkLeg).toHaveBeenCalledTimes(1);
    expect(reserveOrsBudget).toHaveBeenCalledTimes(1);
  });

  it("keeps a valid first provider response after three seconds", async () => {
    vi.useFakeTimers();
    orsApiKey.mockReturnValue("ork_secret");
    const provider = await vi.importActual<typeof import("@/lib/walkRouteProvider")>("@/lib/walkRouteProvider");
    requestWalkLeg.mockImplementation(provider.requestWalkLeg);
    const bend: LngLat = [-0.098, 51.516];
    vi.stubGlobal("fetch", vi.fn((_url, init: RequestInit) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => resolve(Response.json({
        features: [{ geometry: { type: "LineString", coordinates: [A, bend, B] } }],
      })), 3_100);
      init.signal?.addEventListener("abort", () => {
        clearTimeout(timer);
        reject(new DOMException("Aborted", "AbortError"));
      }, { once: true });
    })));

    const pending = get([A, B]);
    await vi.advanceTimersByTimeAsync(3_100);
    const result = await body(await pending);

    expect(result.source).toBe("ors");
    expect(defined(result.line.features[0]).geometry).toEqual({ type: "LineString", coordinates: [A, bend, B] });
    expect(requestWalkLeg).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])("ends a hung retry six seconds after the request starts (caller cancels: %s)", async (cancel) => {
    vi.useFakeTimers();
    orsApiKey.mockReturnValue("ork_secret");
    const provider = await vi.importActual<typeof import("@/lib/walkRouteProvider")>("@/lib/walkRouteProvider");
    requestWalkLeg.mockImplementation(provider.requestWalkLeg);
    const signals: AbortSignal[] = [];
    vi.stubGlobal("fetch", vi.fn((_url, init: RequestInit) => new Promise((_resolve, reject) => {
      signals.push(init.signal!);
      init.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
    })));
    const controller = new AbortController();
    const pending = GET(new Request(`https://pubmaxxing.com/api/walk-route?stops=${encodeURIComponent(encodeStops([A, B]))}`, { signal: controller.signal }));

    await vi.advanceTimersByTimeAsync(4_000);
    expect(signals).toHaveLength(2);
    expect(signals[0]?.aborted).toBe(true);
    expect(signals[1]?.aborted).toBe(false);
    if (cancel) controller.abort();
    else await vi.advanceTimersByTimeAsync(2_000);

    expect(await body(await pending)).toMatchObject({ source: "straight" });
    expect(signals[1]?.aborted).toBe(true);
    expect(requestWalkLeg).toHaveBeenCalledTimes(2);
  });

  it("keeps routed geometry and metrics when another leg fails twice", async () => {
    orsApiKey.mockReturnValue("ork_secret");
    const bend: LngLat = [-0.098, 51.516];
    requestWalkLeg.mockImplementation(async (from: LngLat) => from[0] === A[0] ? routed([A, bend, B]) : failed());

    const { line, source, legs } = await body(await get([A, B, C]));

    expect(source).toBe("straight");
    expect(line.features.map(({ properties, geometry }) => [properties?.source, geometry])).toEqual([
      ["ors", { type: "LineString", coordinates: [A, bend, B] }],
      ["straight", { type: "LineString", coordinates: [B, C] }],
    ]);
    expect(legs).toMatchObject([
      { fromIndex: 0, toIndex: 1, source: "ors" },
      { fromIndex: 1, toIndex: 2, source: "straight" },
    ]);
    expect(requestWalkLeg).toHaveBeenCalledTimes(3);
  });

  it("ignores malformed stops and never 500s", async () => {
    const res = await get("garbage;also,garbage");
    expect(res.status).toBe(200);
    const { source } = await body(res);
    expect(source).toBe("straight");
  });

  it("returns per-leg distances (routed length) so a client can label source-aware", async () => {
    orsApiKey.mockReturnValue("ork_secret");
    // Leg 1 routed via a dog-leg (longer than straight A->B); leg 2 straight.
    requestWalkLeg
      .mockResolvedValueOnce(routed([A, [-0.098, 51.516], B]))
      .mockResolvedValueOnce(failed(false));
    const { legs } = await body(await get([A, B, C]));
    expect(legs).toHaveLength(2);
    expect(legs[0]).toMatchObject({ fromIndex: 0, toIndex: 1, source: "ors" });
    expect(legs[1]).toMatchObject({ fromIndex: 1, toIndex: 2, source: "straight" });
    expect(defined(legs[0]).distanceKm).toBeGreaterThan(0);
  });

  it("covers every stop past the routing cap with straight legs and no provider call", async () => {
    orsApiKey.mockReturnValue("ork_secret");
    requestWalkLeg.mockImplementation(async (from: LngLat, to: LngLat) => routed([from, to]));
    const stops = Array.from({ length: 14 }, (_, i): LngLat => [-0.1 + i * 0.001, 51.51]);
    const { line, legs, source } = await body(await get(stops));
    expect(legs.map((leg) => [leg.toIndex, leg.source])).toEqual([
      ...Array.from({ length: 11 }, (_, i) => [i + 1, "ors"]),
      [12, "straight"],
      [13, "straight"],
    ]);
    expect(requestWalkLeg).toHaveBeenCalledTimes(11);
    expect(source).toBe("straight");
    expect(line.features.at(-1)?.geometry).toEqual({ type: "LineString", coordinates: [stops[12], stops[13]] });
  });

  it("rate-limits a client past its per-window budget with a flat 429", async () => {
    // The limiter allows WALK_ROUTE_RATE_LIMIT requests, then trips on the next.
    for (let i = 0; i < WALK_ROUTE_RATE_LIMIT; i += 1) {
      expect((await get([A, B])).status).toBe(200);
    }
    const limited = await get([A, B]);
    expect(limited.status).toBe(429);
    const payload = (await limited.json()) as { code: string; retryable: boolean };
    expect(payload.code).toBe("RATE_LIMITED");
    expect(payload.retryable).toBe(true);
  });
});

describe("GET /api/walk-route — global daily ORS budget", () => {
  it("keyless: never draws down the daily budget", async () => {
    // No key ⇒ no provider call, so the budget must be untouched.
    const { source } = await body(await get([A, B, C]));
    expect(source).toBe("straight");
    expect(requestWalkLeg).not.toHaveBeenCalled();
    expect(reserveOrsBudget).not.toHaveBeenCalled();
  });

  it("a cached leg is served without drawing down the daily budget", async () => {
    orsApiKey.mockReturnValue("ork_secret");
    requestWalkLeg.mockResolvedValue(routed([A, B]));
    await get([A, B]); // warms the cache: one provider call, one budget draw
    expect(reserveOrsBudget).toHaveBeenCalledTimes(1);
    reserveOrsBudget.mockClear();
    requestWalkLeg.mockClear();

    const { source } = await body(await get([A, B])); // now served from cache
    expect(source).toBe("ors");
    expect(requestWalkLeg).not.toHaveBeenCalled();
    expect(reserveOrsBudget).not.toHaveBeenCalled();
  });

  it("draws exactly one budget unit per ACTUAL provider call", async () => {
    orsApiKey.mockReturnValue("ork_secret");
    requestWalkLeg.mockImplementation(async (from: LngLat, to: LngLat) => routed([from, to]));
    const { source } = await body(await get([A, B, C])); // two uncached legs
    expect(source).toBe("ors");
    expect(requestWalkLeg).toHaveBeenCalledTimes(2);
    expect(reserveOrsBudget).toHaveBeenCalledTimes(2);
  });

  it("over the daily budget: skips the provider and serves the straight line", async () => {
    orsApiKey.mockReturnValue("ork_secret");
    reserveOrsBudget.mockResolvedValue(null); // day exhausted
    requestWalkLeg.mockResolvedValue(routed([A, B])); // would route if ever called
    const { line, source } = await body(await get([A, B, C]));
    expect(source).toBe("straight");
    expect(requestWalkLeg).not.toHaveBeenCalled();
    // The drawable line is the straight fallback through every stop.
    expect((defined(line.features[0]).geometry as GeoJSON.LineString).coordinates).toEqual([A, B, C]);
  });

  it("partial budget: only the funded leg calls the provider, the denied leg is straight", async () => {
    orsApiKey.mockReturnValue("ork_secret");
    // Exactly one leg still has budget; the other is denied (order-independent
    // under Promise.all — whichever leg reserves first gets the single unit).
    reserveOrsBudget.mockResolvedValueOnce({ commit: () => true, release: async () => true }).mockResolvedValue(null);
    requestWalkLeg.mockImplementation(async (from: LngLat, to: LngLat) => routed([from, to]));
    const { legs } = await body(await get([A, B, C]));
    // Both legs asked the budget; only the funded one reached the provider.
    expect(reserveOrsBudget).toHaveBeenCalledTimes(2);
    expect(requestWalkLeg).toHaveBeenCalledTimes(1);
    // One leg routed, one fell back to straight (order-independent).
    const sources = legs.map((leg) => leg.source).sort();
    expect(sources).toEqual(["ors", "straight"]);
  });
});

describe("POST /api/walk-route", () => {
  const post = (body: unknown) => POST(new Request("https://pubmaxxing.com/api/walk-route", { method: "POST", body: JSON.stringify(body) }));

  it("routes a walk from the reader and keeps their start nowhere", async () => {
    orsApiKey.mockReturnValue("ork_secret");
    const steps = [{ text: "Turn left onto Carter Lane", at: 1 }];
    requestWalkLeg.mockResolvedValue({ route: { coordinates: [A, B, C], durationSeconds: null, steps }, retryable: false });
    const res = await post({ from: A, to: C });
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ source: "ors", coordinates: [A, B, C], steps });
    expect(await walkRouteStore().getLeg(legCacheKey(A, C))).toBeNull();
  });

  it("spends no router call on a pub nobody would walk to", async () => {
    orsApiKey.mockReturnValue("ork_secret");
    expect((await post({ from: A, to: [-2.2426, 53.4808] })).status).toBe(400);
    expect((await post({ from: A })).status).toBe(400);
    expect(requestWalkLeg).not.toHaveBeenCalled();
  });
});
