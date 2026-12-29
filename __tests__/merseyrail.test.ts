import { afterEach, describe, expect, it, vi } from "vitest";

import { GET } from "@/app/api/last-merseyrail/route";
import { merseyrail } from "@/lib/merseyrail";

describe("typical last train + decision", () => {
  it("returns order_one_more with plenty of margin mid-evening Mon–Thu", () => {
    // Wednesday 20:00 Europe/London (BST) = 19:00 UTC in July.
    const now = new Date("2026-07-08T19:00:00.000Z");
    const result = merseyrail.computeLastRide({ lat: 53.4046, lng: -2.9802, now });
    expect(result.provider).toBe("merseyrail");
    expect(result.modeLabel).toBe("train");
    expect(result.provenance).toMatch(/Typical Merseyrail last service/i);
    expect(result.station.name.length).toBeGreaterThan(0);
    expect(result.trains.length).toBeGreaterThan(0);
    expect(result.decision?.decision).toBe("order_one_more");
    expect(result.decision?.live).toBe(true);
  });

  it("returns train_risk when the typical last train has already gone", () => {
    // Wednesday 23:55 Europe/London — past Mon–Thu typical last (23:50).
    const now = new Date("2026-07-08T22:55:00.000Z");
    const result = merseyrail.computeLastRide({ lat: 53.4046, lng: -2.9802, now });
    expect(result.decision?.decision).toBe("train_risk");
  });

  it("after midnight, the evening's 23:50 last service reads as gone, not order_one_more", () => {
    // Thursday 00:30 Europe/London (BST) is still Wednesday's service day, and
    // its Mon–Thu 23:50 last service left before midnight.
    const now = new Date("2026-07-08T23:30:00.000Z");
    const result = merseyrail.computeLastRide({ lat: 53.4046, lng: -2.9802, now });
    expect(result.decision?.decision).not.toBe("order_one_more");
    expect(result.decision?.decision).toBe("train_risk");
  });

  it("marks live_data_unavailable when no stations are available", () => {
    const result = merseyrail.computeLastRide({
      lat: 53.4046,
      lng: -2.9802,
      stations: [],
    });
    expect(result.decision?.decision).toBe("live_data_unavailable");
    expect(result.error).toMatch(/Merseyrail/i);
  });
});

describe("GET /api/last-merseyrail", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("returns 200 with a station for Liverpool centre coords on an ordinary day", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-07-07T19:00:00Z") });
    const res = await GET(
      new Request("http://localhost/api/last-merseyrail?lat=53.4046&lng=-2.9802"),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.provider).toBe("merseyrail");
    expect(body.modeLabel).toBe("train");
    expect(body.provenance).toMatch(/Typical Merseyrail last service/i);
    expect(body.station).toEqual(
      expect.objectContaining({
        id: expect.any(String),
        name: expect.any(String),
        distanceM: expect.any(Number),
      }),
    );
    expect(body.station.id.length).toBeGreaterThan(0);
    expect(body.trains.length).toBeGreaterThan(0);
    expect(body.decision).toEqual(
      expect.objectContaining({
        decision: expect.any(String),
        stationName: body.station.name,
      }),
    );
    expect(body.decision.destinationLabel).toBeNull();
    expect(res.headers.get("cache-control")).toMatch(/s-maxage=300/);
  });
});
