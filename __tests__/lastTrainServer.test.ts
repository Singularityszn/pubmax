import { createHash } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

import stationPack from "@/data/tfl_rail_stations.json";

import {
  lastJourneysForDay,
  nextFromSchedulesAfter,
  serviceFrameNowMinutes,
  stableCacheControl,
  summarizeLineStatuses,
} from "@/lib/lastTrain.server";
import { nearestTflStationAtAnyDistance, nearestTflStations } from "@/lib/tflStations.server";
import { mergeTimetableSchedules } from "@/lib/tflTimetableRead.server";

describe("last-train server seams", () => {
  it("takes the earliest of the last trains across directions, as at Knightsbridge", () => {
    // Piccadilly line at Knightsbridge: the last westbound train is 00:37 and the last eastbound is 00:28.
    const span = lastJourneysForDay(
      [
        { name: "Daily", direction: "inbound", lastJourney: { hour: "24", minute: "37" } },
        { name: "Daily", direction: "outbound", lastJourney: { hour: "24", minute: "28" } },
      ],
      "mon-thu",
    );

    expect(span).toEqual({ first: 24 * 60 + 28, last: 24 * 60 + 37 });
  });

  it("takes the latest journey inside one direction and only the day's schedules", () => {
    const schedules = [
      // An early positioning run is not the direction's last train.
      { name: "Monday - Thursday", direction: "inbound", lastJourney: { hour: "5", minute: "42" } },
      { name: "Monday - Thursday", direction: "inbound", lastJourney: { hour: "24", minute: "54" } },
      { name: "Monday - Thursday", direction: "outbound", lastJourney: { hour: "23", minute: "53" } },
      { name: "Friday", direction: "inbound", lastJourney: { hour: "27", minute: "18" } },
      { name: "Friday", direction: "outbound", lastJourney: { hour: "27", minute: "32" } },
    ];

    expect(lastJourneysForDay(schedules, "mon-thu")).toEqual({ first: 23 * 60 + 53, last: 24 * 60 + 54 });
    expect(lastJourneysForDay(schedules, "fri")).toEqual({ first: 27 * 60 + 18, last: 27 * 60 + 32 });
    expect(lastJourneysForDay(schedules, "sun")).toBeNull();
  });

  it("never takes a morning run for a last train", () => {
    const daily = (direction: string, hour: number, minute: number) => ({ name: "Daily", direction, lastJourney: { hour, minute } });
    // Piccadilly line at Ickenham in the closure of December 2026: one train a day each way.
    expect(lastJourneysForDay([daily("outbound", 5, 22), daily("inbound", 25, 28)], "mon-thu"))
      .toEqual({ first: 25 * 60 + 28, last: 25 * 60 + 28, oneDirection: true });
    expect(lastJourneysForDay([daily("outbound", 5, 22), daily("inbound", 5, 40)], "mon-thu")).toBeNull();
    // A malformed schedule in the morning direction can be its real last train.
    expect(lastJourneysForDay([daily("outbound", 5, 22), daily("outbound", 24, 60), daily("inbound", 25, 28)], "mon-thu")).toBeNull();
    // Kensington (Olympia) on a weekday has the earliest real last train in London.
    const olympia = [{ name: "Monday - Friday", direction: "outbound", lastJourney: { hour: "20", minute: "40" } }];
    expect(lastJourneysForDay(olympia, "mon-thu")).toEqual({ first: 20 * 60 + 40, last: 20 * 60 + 40 });
  });

  it("keeps the direction of every schedule from timetable disambiguation options", async () => {
    const resolve = vi.fn(async (uri: string) => ({
      ...(uri === "/north" ? { direction: "inbound" } : {}),
      timetable: {
        routes: [{ schedules: [{ name: uri, lastJourney: { hour: 23, minute: 30 } }] }],
      },
    }));

    const schedules = await mergeTimetableSchedules(
      {
        disambiguation: {
          disambiguationOptions: [{ uri: "/north" }, {}, { uri: "/south" }, { uri: "/north" }],
        },
      },
      resolve,
    );

    // TfL repeats an address in its list. Each is read once.
    expect(resolve).toHaveBeenCalledTimes(2);
    // TfL names the direction. An answer with no name is a direction of its own.
    expect(schedules.map(({ name, direction }) => [name, direction])).toEqual([["/north", "inbound"], ["/south", "/south"]]);
  });

  it("gives the line no schedule when one direction has no answer", async () => {
    const schedules = await mergeTimetableSchedules(
      { disambiguation: { disambiguationOptions: [{ uri: "/north" }, { uri: "/south" }] } },
      async (uri) => (uri === "/north"
        ? { direction: "inbound", timetable: { routes: [{ schedules: [{ name: "Daily", lastJourney: { hour: 24, minute: 37 } }] }] } }
        : null),
    );

    expect(schedules).toEqual([]);
  });

  it("orders upcoming timetable departures and lists none once all have gone", () => {
    const schedules = [
      { name: "Monday - Friday", lastJourney: { hour: 23, minute: 45 } },
      { name: "Monday - Friday", lastJourney: { hour: 23, minute: 45 } },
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
    // In July the 04:00 London boundary is 03:00 UTC.
    const request = new Date("2026-07-11T02:57:00Z");
    const end = Date.parse("2026-07-11T03:00:00Z");
    expect(stableCacheControl(request, request.getTime())).toBe(
      "public, s-maxage=60, stale-while-revalidate=60",
    );
    // 03:58:30: 90 s to the 04:00 rollover, leaving five seconds for delivery.
    expect(stableCacheControl(request, end - 90_000)).toBe(
      "public, s-maxage=60, stale-while-revalidate=25",
    );
    expect(stableCacheControl(request, end - 30_000)).toBe(
      "public, s-maxage=25",
    );
    expect(stableCacheControl(request, end - 5_000)).toBe("no-store");
    expect(stableCacheControl(new Date(end - 500), end + 100)).toBe("no-store");
  });

  it("ignores good service, a National Rail timetable link and overnight closures, and keeps a strike", () => {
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
        id: "greater-anglia",
        name: "Greater Anglia",
        modeName: "national-rail",
        lineStatuses: [{ statusSeverityDescription: "Special Service", reason: "https://www.nationalrail.co.uk/service-disruptions/broxbourne-20260410/" }],
      },
      {
        id: "great-western-railway",
        name: "Great Western Railway",
        modeName: "national-rail",
        lineStatuses: [
          { statusSeverityDescription: "Special Service", reason: "https://www.nationalrail.co.uk/service-disruptions/gloucester-20260305/" },
          { statusSeverityDescription: "Severe Delays" },
        ],
      },
      {
        id: "southern",
        name: "Southern",
        modeName: "national-rail",
        lineStatuses: [{ statusSeverityDescription: "Special Service", reason: "Last trains leave early tonight. https://www.nationalrail.co.uk/" }],
      },
      {
        // TfL's own wording for the strike of 17 and 18 February 2027.
        id: "piccadilly",
        name: "Piccadilly",
        modeName: "tube",
        lineStatuses: [{ statusSeverityDescription: "Special Service", reason: "TUBE STRIKE: Some London Underground Tube drivers are planning to take strike action." }],
      },
      {
        id: "district",
        name: "District",
        lineStatuses: [{ statusSeverityDescription: "Part Closure" }],
      },
    ];
    const result = summarizeLineStatuses(statuses, new Date("2026-07-12T01:30:00.000Z"));

    expect(result.summary).toBe(
      "Central: Severe Delays · Great Western Railway: Severe Delays · Southern: Special Service · Piccadilly: Special Service · District: Part Closure",
    );
    expect(result.goodService.get("victoria")).toBe(true);
    expect(result.goodService.get("jubilee")).toBe(false);
    expect(result.goodService.get("greater-anglia")).toBe(false);
    expect([...result.affectedLineIds]).toEqual(["central", "great-western-railway", "southern", "piccadilly", "district"]);

    const evening = summarizeLineStatuses(statuses, new Date("2026-07-12T19:00:00.000Z"));
    expect(evening.summary).toBe(`Jubilee: Service Closed · ${result.summary}`);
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
    // The nearest station to this pub is 1.7 km away. That is out of reach, and it still has a name.
    expect(nearestTflStations({ lat: 51.4683976, lng: -0.3245885 })).toEqual([]);
    const beyondReach = nearestTflStationAtAnyDistance({ lat: 51.4683976, lng: -0.3245885 });
    expect([beyondReach.id, Math.round(beyondReach.distance)]).toEqual(["910GRICHMND", 1716]);
  });

  it("holds every station of the last build, unchanged", () => {
    // scripts/build_tfl_rail_stations.mjs prints both figures. A station that goes missing,
    // a moved point or a changed line changes the hash.
    expect(stationPack.stations).toHaveLength(468);
    expect(createHash("sha256").update(JSON.stringify(stationPack.stations)).digest("hex")).toBe(
      "309a5a725cf9b99d32f5d56c6373d8ba19a6b4d53f113beac9070c19c2efebb5",
    );
  });

  it("holds the record TfL's search gives where TfL's line lists hold another", () => {
    // TfL's answers on 29 Dec 2026.
    const listed = (lat: number, lng: number) =>
      nearestTflStations({ lat, lng }).map((station) => [station.id, Math.round(station.distance)]);
    // Two records of one station, 220 m apart. Both are in the search.
    expect(listed(51.582, -0.076)).toEqual([
      ["910GSEVNSIS", 59],
      ["940GZZLUSVS", 279],
      ["910GSTOTNHM", 325],
      ["910GSTMFDHL", 840],
      ["940GZZLUTMH", 1284],
    ]);
    // Two records on the line lists. The search gives one.
    expect(listed(51.464, -0.17)).toEqual([["910GCLPHMJC", 29]]);
    // The search gives a record that no line list holds.
    expect(listed(51.646, -0.384)).toEqual([["910GBUSHEY", 70], ["910GWATFDHS", 912]]);
    expect(listed(51.664, -0.397)).toEqual([["910GWATFDJ", 75], ["910GWATFDHS", 1314]]);
  });

  it("gives a station its rail lines only, in TfL's order", () => {
    // TfL lists bus routes 18, 205, 27 and 453 before the Tube lines at Baker Street.
    const [bakerStreet] = nearestTflStations({ lat: 51.5226, lng: -0.1571 });
    expect(bakerStreet?.id).toBe("940GZZLUBST");
    expect(bakerStreet?.lines.map((line) => line.id)).toEqual([
      "bakerloo",
      "circle",
      "hammersmith-city",
      "jubilee",
      "metropolitan",
    ]);
    const railModes = new Set(["tube", "dlr", "elizabeth-line", "overground", "national-rail"]);
    const notRail = stationPack.stations.filter((station) => {
      const railLines = new Set(
        station.lineModeGroups.filter((group) => railModes.has(group.modeName)).flatMap((group) => group.lineIdentifier),
      );
      return station.lines.length === 0 || station.lines.some((line) => !railLines.has(line.id));
    });
    expect(notRail.map((station) => station.id)).toEqual([]);
  });
});
