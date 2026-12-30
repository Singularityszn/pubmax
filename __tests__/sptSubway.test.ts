import { describe, expect, it } from "vitest";

import { sptSubway } from "@/lib/sptSubway";

describe("SPT Subway stations", () => {
  it("finds the nearest stop to Glasgow city centre (55.86, -4.25)", () => {
    const nearest = sptSubway.nearestStation(55.86, -4.25);
    expect(nearest).not.toBeNull();
    expect(nearest!.name.length).toBeGreaterThan(0);
    expect(nearest!.distanceM).toBeLessThan(1500);
    expect(nearest!.lines.length).toBeGreaterThan(0);
    // Centre sits between Buchanan Street / St Enoch — either is fine.
    expect(["Buchanan Street", "St Enoch", "Cowcaddens"]).toContain(nearest!.name);
  });
});

describe("typical last subway + decision", () => {
  it("returns order_one_more with plenty of margin mid-evening Mon–Thu", () => {
    // Wednesday 20:00 Europe/London (BST) = 19:00 UTC in July.
    const now = new Date("2026-07-08T19:00:00.000Z");
    const result = sptSubway.computeLastRide({ lat: 55.86, lng: -4.25, now });
    expect(result.provider).toBe("spt-subway");
    expect(result.modeLabel).toBe("subway");
    expect(result.provenance).toMatch(/before 18:00 on Sunday/i);
    expect(result.station.name.length).toBeGreaterThan(0);
    expect(result.trains.length).toBeGreaterThan(0);
    expect(result.decision?.decision).toBe("order_one_more");
    expect(result.decision?.live).toBe(true);
  });

  it("does not offer one more on a Sunday evening after the Subway has shut", () => {
    // Sunday 19:00 Europe/London (BST) = 18:00 UTC in July.
    const now = new Date("2026-07-12T18:00:00.000Z");
    const result = sptSubway.computeLastRide({ lat: 55.86, lng: -4.25, now });
    expect(result.decision?.decision).not.toBe("order_one_more");
  });

  it("withholds every clock on a holiday, including the Scottish substitute for 2 January", () => {
    for (const day of ["2027-12-25", "2027-01-04"]) {
      const now = new Date(`${day}T20:00:00Z`);
      const result = sptSubway.computeLastRide({ lat: 55.8609, lng: -4.2514, now });
      expect(result.trains).toEqual([]);
      expect(result.departures).toEqual([]);
      expect(result.provenance).toBeUndefined();
      expect(result.decision).toMatchObject({
        decision: "train_risk",
        leaveByIso: null,
        disruptionSummary: expect.stringContaining("SPT"),
      });
    }
  });

  it("returns train_risk when the typical last subway has already gone", () => {
    // Wednesday 23:10 Europe/London — past Mon–Thu typical last (23:00).
    const now = new Date("2026-07-08T22:10:00.000Z");
    const result = sptSubway.computeLastRide({ lat: 55.86, lng: -4.25, now });
    expect(result.decision?.decision).toBe("train_risk");
  });

  it("after midnight, the evening's 23:00 last service reads as gone, not order_one_more", () => {
    // Thursday 00:30 Europe/London (BST) is still Wednesday's service day, and
    // its Mon–Thu 23:00 last service left before midnight.
    const now = new Date("2026-07-08T23:30:00.000Z");
    const result = sptSubway.computeLastRide({ lat: 55.86, lng: -4.25, now });
    expect(result.decision?.decision).not.toBe("order_one_more");
    expect(result.decision?.decision).toBe("train_risk");
  });

  it("marks live_data_unavailable when no stations are available", () => {
    const result = sptSubway.computeLastRide({
      lat: 55.86,
      lng: -4.25,
      stations: [],
    });
    expect(result.decision?.decision).toBe("live_data_unavailable");
    expect(result.error).toMatch(/Subway/i);
  });
});
