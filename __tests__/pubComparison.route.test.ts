import { beforeEach, describe, expect, it, vi } from "vitest";

const reads = vi.hoisted(() => ({ catalogue: vi.fn(), compare: vi.fn(), seed: vi.fn(), nearby: vi.fn(), third: vi.fn(), limited: vi.fn() }));
vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));
vi.mock("@/lib/pintDrops", () => ({ isLimited: reads.limited }));
vi.mock("@/lib/supabase", () => ({ clientIp: () => "127.0.0.1", hashIp: () => "test-hash" }));
vi.mock("@/lib/pubComparison.server", () => ({
  loadPubComparisonCatalogue: reads.catalogue,
  loadPubComparison: reads.compare,
  loadPubComparisonSeed: reads.seed,
  loadNearbyPubComparisons: reads.nearby,
  loadThirdPub: reads.third,
  PubComparisonReadError: class extends Error {
    constructor(public readonly status: number, message: string) { super(message); }
  },
}));

import { PubComparisonReadError } from "@/lib/pubComparison.server";
import { GET, POST } from "@/app/api/pub-comparison/route";

const input = { venueIds: ["venue-a"], order: [{ category: "beer", drinkLabel: "Guinness", serving: "pint", quantity: 1 }] };
const request = (body: unknown = input) => new Request("https://pubmaxxing.com/api/pub-comparison", {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
});

beforeEach(() => {
  vi.clearAllMocks();
  reads.limited.mockResolvedValue(false);
  reads.catalogue.mockResolvedValue({ status: "ready", venues: [], drinks: [], meetingPoints: [], coverage: "ready" });
  reads.compare.mockResolvedValue({ status: "ready", venues: [], completeVenueCount: 0, meetingPoint: null });
  reads.seed.mockResolvedValue({ request: { venueIds: ["venue-a"], order: [] }, venues: [] });
  reads.nearby.mockResolvedValue({ origin: {}, venues: [] });
});

describe("pub comparison HTTP contract", () => {
  it("accepts two different public pub ids for a third option without collecting replies or location", async () => {
    const third = ["venue-a", "venue-b"];
    reads.third.mockResolvedValueOnce({ pub: null });
    const response = await POST(request({ third }));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(reads.third).toHaveBeenCalledWith(third);
    for (const body of [{ third, replies: [3, 2] }, { third, lat: 51 }, { third: ["x", "x"] }, { third: ["x"] }]) {
      expect((await POST(request(body))).status).toBe(400);
    }
    expect(reads.third).toHaveBeenCalledTimes(1);
  });

  it("keeps nearby order searches private and rejects unrecognised constraints", async () => {
    const nearby = { request: input, excludedVenueIds: ["venue-b"], budgetPence: 2000 };
    const response = await POST(request({ nearby }));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(reads.nearby).toHaveBeenCalledWith(nearby);
    expect((await POST(request({ nearby: { ...nearby, latitude: 51.5 } }))).status).toBe(400);
    expect((await POST(request({ nearby: { ...nearby, budgetPence: -1 } }))).status).toBe(400);
    expect((await POST(request({ nearby: { ...nearby, sort: "unknown" } }))).status).toBe(400);
    expect(reads.nearby).toHaveBeenCalledTimes(1);
    const byDistance = { ...nearby, sort: "distance" };
    expect((await POST(request({ nearby: byDistance }))).status).toBe(200);
    expect(reads.nearby).toHaveBeenLastCalledWith(byDistance);
  });

  it("returns a private result without putting the order into a URL", async () => {
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(reads.compare).toHaveBeenCalledWith(input, expect.any(AbortSignal));
  });
});

describe("private error responses", () => {
  it.each([
    ["GET", 400], ["GET", 404], ["GET", 503],
    ["POST", 400], ["POST", 404], ["POST", 503],
  ] as const)("keeps %s data status %s private", async (method, status) => {
    reads.catalogue.mockRejectedValue(new PubComparisonReadError(status, "A selected pub cannot be read."));
    reads.compare.mockRejectedValue(new PubComparisonReadError(status, "A selected pub cannot be read."));
    const response = method === "GET"
      ? await GET(new Request("https://pubmaxxing.com/api/pub-comparison?venues=venue-a"))
      : await POST(request());
    expect(response.status).toBe(status);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toMatchObject({ error: "A selected pub cannot be read.", retryable: status === 503 });
  });
  it.each(["GET", "POST"])("keeps %s rate limits private and stops the data read", async (method) => {
    reads.limited.mockResolvedValue(true);
    const response = method === "GET"
      ? await GET(new Request("https://pubmaxxing.com/api/pub-comparison"))
      : await POST(request());
    expect(response.status).toBe(429);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(reads.catalogue).not.toHaveBeenCalled();
    expect(reads.compare).not.toHaveBeenCalled();
  });
});
