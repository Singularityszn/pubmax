import { describe, expect, it, vi } from "vitest";

import {
  latestJourneyForDay,
  nextFromSchedulesAfter,
  serviceFrameNowMinutes,
  stableCacheControl,
  summarizeLineStatuses,
} from "@/lib/lastTrain.server";
import { nearestTflStations } from "@/lib/tflStations.server";
import { mergeTimetableSchedules } from "@/lib/tflTimetableRead.server";

describe("last-train server seams", () => {
  it("selects latest matching journey and keeps after-midnight service latest", () => {
    const latest = latestJourneyForDay(
      [
        { name: "Monday - Friday", lastJourney: { hour: "23", minute: "58" } },
        { name: "Monday - Friday", lastJourney: { hour: "24", minute: "17" } },
        { name: "Saturday", lastJourney: { hour: "25", minute: "10" } },
      ],
      "mon-thu",
    );

    expect(latest).toEqual({ hour: "24", minute: "17" });
  });

  it("merges all schedules from timetable disambiguation options", async () => {
    const resolve = vi.fn(async (uri: string) => ({
      timetable: {
        routes: [{ schedules: [{ name: uri, lastJourney: { hour: 23, minute: 30 } }] }],
      },
    }));

    const schedules = await mergeTimetableSchedules(
      {
        disambiguation: {
          disambiguationOptions: [{ uri: "/north" }, {}, { uri: "/south" }],
        },
      },
      resolve,
    );

    expect(resolve).toHaveBeenCalledTimes(2);
    expect(schedules.map((schedule) => schedule.name)).toEqual(["/north", "/south"]);
  });

  it("orders upcoming timetable departures and lists none once all have gone", () => {
    const schedules = [
      { name: "Monday - Friday", lastJourney: { hour: 23, minute: 45 } },
      { name: "Monday - Friday", lastJourney: { hour: 24, minute: 15 } },
      { name: "Monday - Friday", lastJourney: { hour: 22, minute: 30 } },
    ];

    expect(nextFromSchedulesAfter(schedules, "mon-thu", 23 * 60)).toEqual([
      { clock: "23:45" },
      { clock: "00:15" },
    ]);
    // 02:00 in the service frame: every train has left. A departed train is
    // never presented as a next departure.
    expect(nextFromSchedulesAfter(schedules, "mon-thu", 26 * 60)).toEqual([]);
  });

  it("puts the small hours after the evening in the service frame", () => {
    expect(serviceFrameNowMinutes(new Date(2026, 6, 10, 23, 30))).toBe(1410);
    expect(serviceFrameNowMinutes(new Date(2026, 6, 11, 3, 59))).toBe(1679);
    expect(serviceFrameNowMinutes(new Date(2026, 6, 11, 4, 0))).toBe(240);
  });

  it("keeps the stable scope's shared cache short and inside the service day", () => {
    expect(stableCacheControl(new Date(2026, 6, 11, 22, 0, 0))).toBe(
      "public, s-maxage=60, stale-while-revalidate=60",
    );
    // 03:58:30: 90 s to the 04:00 rollover, so fresh plus stale ends at it.
    expect(stableCacheControl(new Date(2026, 6, 11, 3, 58, 30))).toBe(
      "public, s-maxage=60, stale-while-revalidate=30",
    );
    expect(stableCacheControl(new Date(2026, 6, 11, 3, 59, 30))).toBe(
      "public, s-maxage=30",
    );
  });

  it("aggregates disrupted lines, and ignores good service and the overnight Service Closed only", () => {
    const statuses = [
      {
        id: "victoria",
        name: "Victoria",
        lineStatuses: [{ statusSeverityDescription: "Good Service" }],
      },
      {
        id: "jubilee",
        name: "Jubilee",
        lineStatuses: [{ statusSeverityDescription: "Service Closed" }],
      },
      {
        id: "central",
        name: "Central",
        lineStatuses: [{ statusSeverityDescription: "Severe Delays" }],
      },
      {
        id: "district",
        name: "District",
        lineStatuses: [{ statusSeverityDescription: "Part Closure" }],
      },
    ];
    const result = summarizeLineStatuses(statuses, new Date("2026-07-12T01:30:00.000Z"));

    expect(result.summary).toBe("Central: Severe Delays · District: Part Closure");
    expect([...result.affectedLineIds]).toEqual(["central", "district"]);

    const evening = summarizeLineStatuses(statuses, new Date("2026-07-12T19:00:00.000Z"));
    expect(evening.summary).toBe("Jubilee: Service Closed · Central: Severe Delays · District: Part Closure");
  });

  it("lists a pub's stations as TfL's own search does: its order, its distance and its reach", () => {
    // TfL's answer for this point on 29 Dec 2026, radius 1,500 m.
    const stations = nearestTflStations({ lat: 51.525, lng: -0.105 });
    expect(stations.map((station) => [station.id, Math.round(station.distance)])).toEqual([
      ["940GZZLUFCN", 528],
      ["910GFRNDXR", 615],
      ["940GZZLUBBN", 716],
      ["940GZZLUAGL", 851],
      ["940GZZLUCHL", 879],
    ]);
    // TfL measures from the rounded point, so a pub in the same cell gets the same figures.
    expect(nearestTflStations({ lat: 51.5252, lng: -0.1049 })).toEqual(stations);
    // The nearest station to this pub is 1.7 km away.
    expect(nearestTflStations({ lat: 51.4683976, lng: -0.3245885 })).toEqual([]);
  });
});
