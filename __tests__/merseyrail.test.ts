import { describe, expect, it } from "vitest";

import { GET } from "@/app/api/last-merseyrail/route";
import { merseyrail } from "@/lib/merseyrail";
import seed from "@/public/data/cities/liverpool/merseyrail_stations.json";
import {
  lastRideApiPath,
  lastRideFetchUrl,
  lastRideProviderForCity,
} from "@/lib/lastRide";

describe("lastRide routing (Liverpool)", () => {
  it("maps liverpool → /api/last-merseyrail with merseyrail provider", () => {
    expect(lastRideApiPath("liverpool")).toBe("/api/last-merseyrail");
    expect(lastRideProviderForCity("liverpool")).toBe("merseyrail");
    expect(lastRideFetchUrl("liverpool", 53.41, -2.98)).toBe(
      "/api/last-merseyrail?lat=53.41&lng=-2.98",
    );
  });
});

describe("Merseyrail stations", () => {
  it("loads the bundled seed with key city stops", () => {
    const { stations } = seed;
    expect(stations.length).toBeGreaterThanOrEqual(15);
    expect(stations.length).toBeLessThanOrEqual(30);
    const names = stations.map((s) => s.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "Liverpool Central",
        "James Street",
        "Moorfields",
        "Sandhills",
        "Hamilton Square",
        "Conway Park",
        "Birkenhead Central",
      ]),
    );
  });

  it("finds the nearest stop to Liverpool city centre", () => {
    const nearest = merseyrail.nearestStation(53.4046, -2.9802);
    expect(nearest).not.toBeNull();
    expect(nearest!.name).toMatch(/Central|Lime Street|Moorfields|James/i);
    expect(nearest!.distanceM).toBeLessThan(800);
    expect(nearest!.lines.length).toBeGreaterThan(0);
  });

  it("returns null for empty station lists", () => {
    expect(merseyrail.nearestStation(53.41, -2.98, [])).toBeNull();
  });
});

describe("typical last train + decision", () => {
  it("uses conservative day-type clocks", () => {
    expect(merseyrail.typicalLast["mon-thu"]).toEqual({ hour: 23, minute: 50 });
    expect(merseyrail.typicalLast["fri"]).toEqual({ hour: 24, minute: 35 });
    expect(merseyrail.typicalLast["sat"]).toEqual({ hour: 24, minute: 50 });
    expect(merseyrail.typicalLast["sun"]).toEqual({ hour: 23, minute: 20 });
  });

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
  it("400s when lat/lng are missing or invalid", async () => {
    const res = await GET(new Request("http://localhost/api/last-merseyrail"));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Add valid lat and lng coordinates.", code: "INVALID_REQUEST", retryable: false });
  });

  it("returns 200 with a station for Liverpool centre coords", async () => {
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
