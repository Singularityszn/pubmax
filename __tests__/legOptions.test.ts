import { afterEach, describe, expect, it, vi } from "vitest";

import {
  estimatedRouteSteps,
  formatLegFare,
  legOptionName,
  legOptionsSourceNote,
  legWalkSummary,
} from "@/lib/legOptions";
import { legOptionsFromTfl, tflLondonDeparture } from "@/lib/tflLegOptions.server";

// The shape TfL's Journey Planner answers in (api.tfl.gov.uk/Journey/
// JourneyResults), cut to what the options read: a journey's minutes, its
// fare in pence, and each leg's mode, line, walking metres and [lat, lng] path string.
const path = (from: [number, number], to: [number, number]) => `[[${from[0]}, ${from[1]}],[${to[0]}, ${to[1]}]]`;
const soho: [number, number] = [51.5145, -0.1318];
const station: [number, number] = [51.5163, -0.1304];
const marylebone: [number, number] = [51.5235, -0.158];

const transit = {
  journeys: [
    {
      duration: 31,
      fare: { totalCost: 600 },
      legs: [
        { duration: 8, mode: { id: "walking" }, path: { lineString: path(soho, station) } },
        { duration: 12, mode: { id: "elizabeth-line" }, routeOptions: [{ name: "Elizabeth line" }], path: { lineString: path(station, marylebone) } },
      ],
    },
    {
      duration: 26,
      fare: { totalCost: 300, fares: [{ chargeLevel: "Off Peak" }] },
      legs: [
        { duration: 9, distance: 581, mode: { id: "walking" }, path: { lineString: path(soho, station) } },
        { duration: 4, mode: { id: "tube" }, routeOptions: [{ name: "Bakerloo" }], path: { lineString: path(station, marylebone) } },
      ],
    },
    {
      duration: 24,
      legs: [
        { duration: 5, mode: { id: "walking" }, path: { lineString: path(soho, station) } },
        { duration: 3, mode: { id: "bus" }, routeOptions: [{ name: "98" }], path: { lineString: path(station, marylebone) } },
      ],
    },
    // A walk-only answer in the transit question: the walk is never listed twice.
    { duration: 30, legs: [{ duration: 30, mode: { id: "walking" }, path: { lineString: path(soho, marylebone) } }] },
  ],
};
const walking = {
  journeys: [{ duration: 29, legs: [{ duration: 29, distance: 2100, mode: { id: "walking" }, path: { lineString: path(soho, marylebone) } }] }],
};

describe("the options for one leg", () => {
  it("offers TfL's walk and its rides, fastest first, with the fastest and the cheapest marked", () => {
    const options = legOptionsFromTfl(transit, walking);
    expect(options.map((option) => [option.id, option.minutes, option.farePence, option.fastest, option.cheapest])).toEqual([
      ["transit-2", 24, null, true, false],
      ["transit-1", 26, 300, false, false],
      ["walk", 29, 0, false, true],
      ["transit-0", 31, 600, false, false],
    ]);
    expect(options.map(legOptionName)).toEqual(["Bus 98", "Tube · Bakerloo", "Walk", "Elizabeth line"]);
  });

  it("never makes an option with no listed fare the cheapest", () => {
    const options = legOptionsFromTfl({ journeys: [transit.journeys[2]!] }, null);
    expect(options).toHaveLength(1);
    expect(options[0]!.cheapest).toBe(false);
    expect(options[0]!.fastest).toBe(true);
  });

  it("keeps at most three rides, and drops journeys with no time or no path", () => {
    const many = { journeys: [...transit.journeys.slice(0, 3), transit.journeys[1]!, transit.journeys[0]!] };
    expect(legOptionsFromTfl(many, null).filter((option) => option.kind === "transit")).toHaveLength(3);
    const broken = {
      journeys: [
        { legs: transit.journeys[0]!.legs },
        { duration: 10, legs: [{ duration: 10, mode: { id: "tube" }, path: { lineString: "[]" } }] },
      ],
    };
    expect(legOptionsFromTfl(broken, null)).toEqual([]);
  });

  it("estimates a walk TfL will not plan as a straight line, free but never the fastest", () => {
    const ends = { from: { lat: soho[0], lng: soho[1] }, to: { lat: marylebone[0], lng: marylebone[1] } };
    const options = legOptionsFromTfl({ journeys: [transit.journeys[1]!] }, null, ends);
    const walk = options.find((option) => option.kind === "walk")!;
    expect(walk.estimate).toBe(true);
    expect(walk.farePence).toBe(0);
    expect(walk.cheapest).toBe(true);
    // About 2.1 km in a straight line at 4.8 km/h is 26 minutes, as fast as the
    // tube on paper, but a straight line is shorter than any real walk.
    expect(walk.minutes).toBe(26);
    expect(walk.fastest).toBe(false);
    expect(walk.parts[0]!.path).toEqual([[soho[1], soho[0]], [marylebone[1], marylebone[0]]]);
    expect(options.find((option) => option.kind === "transit")!.fastest).toBe(true);
    // With nothing timed on offer, the estimate is all there is.
    expect(legOptionsFromTfl(null, null, ends)[0]).toMatchObject({ id: "walk", estimate: true, fastest: true, cheapest: true });
  });
});

describe("tflLondonDeparture", () => {
  it("asks in London's wall clock across GMT, BST and midnight", () => {
    expect(tflLondonDeparture(new Date("2026-11-15T21:30:00Z"))).toEqual({
      query: "&date=20261115&time=2130&timeIs=Departing",
      echo: "2026-11-15T21:30:00",
    });
    expect(tflLondonDeparture(new Date("2026-07-10T20:30:00Z")).query).toBe("&date=20260710&time=2130&timeIs=Departing");
    expect(tflLondonDeparture(new Date("2026-07-10T23:30:00Z")).query).toBe("&date=20260711&time=0030&timeIs=Departing");
  });
});

describe("the words", () => {
  it("prices a walk as free, a ride in pounds, and never guesses a missing fare", () => {
    expect(formatLegFare(0)).toBe("Free");
    expect(formatLegFare(280)).toBe("£2.80");
    expect(formatLegFare(null)).toBe("Fare not listed");
  });

  it("estimates steps only from a distance, and labels a walk, an estimate and a ride's walking apart", () => {
    expect(estimatedRouteSteps(null)).toBeNull();
    expect(estimatedRouteSteps(0)).toBeNull();
    expect(estimatedRouteSteps(750)).toBe(1000);
    expect(legWalkSummary({ kind: "walk", estimate: false, walkMetres: 1234 })).toBe("1.2 km · about 1,650 steps");
    expect(legWalkSummary({ kind: "walk", estimate: false, walkMetres: 949 })).toBe("950 m · about 1,270 steps");
    expect(legWalkSummary({ kind: "walk", estimate: false, walkMetres: 950 })).toBe("950 m · about 1,270 steps");
    expect(legWalkSummary({ kind: "walk", estimate: false, walkMetres: 999 })).toBe("1.0 km · about 1,330 steps");
    expect(legWalkSummary({ kind: "walk", estimate: false, walkMetres: 999.6 })).toBe("1.0 km · about 1,330 steps");
    expect(legWalkSummary({ kind: "walk", estimate: false, walkMetres: 1000 })).toBe("1.0 km · about 1,330 steps");
    expect(legWalkSummary({ kind: "walk", estimate: true, walkMetres: 2100 })).toBe("~2.1 km straight line · about 2,800 steps");
    expect(legWalkSummary({ kind: "transit", estimate: false, walkMetres: 448 })).toBe("450 m on foot · about 600 steps");
    expect(legWalkSummary({ kind: "transit", estimate: false, walkMetres: 0 })).toBeNull();
    expect(legWalkSummary({ kind: "transit", estimate: false, walkMetres: null })).toBeNull();
  });

  it("says what TfL answered for, and adds the fare and step bases only when they apply", () => {
    const options = legOptionsFromTfl(transit, walking);
    expect(legOptionsSourceNote({ basis: "now" }, options)).toBe(
      "Times, distances and fares from TfL, if you leave now. A fare is TfL's listed pay as you go fare. Your final charge can differ. Steps are estimated from distance at 75 cm a step, not counted.",
    );
    // A confirmed later departure reads in London time, in GMT and in BST.
    expect(legOptionsSourceNote({ basis: "at", at: "2026-11-15T21:30:00.000Z" }, options)).toMatch(/^Times, distances and fares from TfL, leaving at 21:30\./);
    expect(legOptionsSourceNote({ basis: "at", at: "2026-07-10T20:30:00.000Z" }, options)).toMatch(/leaving at 21:30\./);
    // Without a timetabled answer only the walk is TfL's; an estimate alone is ours.
    const walkOnly = legOptionsFromTfl(null, walking);
    expect(legOptionsSourceNote(null, walkOnly)).toBe("Walking times and distances from TfL. Steps are estimated from distance at 75 cm a step, not counted.");
    const ends = { from: { lat: soho[0], lng: soho[1] }, to: { lat: marylebone[0], lng: marylebone[1] } };
    expect(legOptionsSourceNote(null, legOptionsFromTfl(null, null, ends))).toBe(
      "A straight-line time is our own estimate. Steps are estimated from distance at 75 cm a step, not counted.",
    );
    // An unpriced ride adds no fare basis, because there is no fare to qualify.
    expect(legOptionsSourceNote({ basis: "now" }, legOptionsFromTfl({ journeys: [transit.journeys[2]!] }, null))).toBe(
      "Times, distances and fares from TfL, if you leave now.",
    );
  });
});

describe("GET /api/leg-options", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  const url = (query: string) => new Request(`http://localhost/api/leg-options?${query}`, { headers: { "x-forwarded-for": "198.51.100.77" } });

  it("is unavailable, without asking TfL, outside London, and when TfL answers neither question", async () => {
    const fetchSpy = vi.fn(async () => new Response("down", { status: 503 }));
    vi.stubGlobal("fetch", fetchSpy);
    const { GET } = await import("@/app/api/leg-options/route");
    const outside = await (await GET(url("from=53.48,-2.24&to=53.47,-2.25"))).json();
    expect(outside).toEqual({ status: "unavailable", options: [], departure: null });
    expect(fetchSpy).not.toHaveBeenCalled();
    const down = await (await GET(url("from=51.5145,-0.1318&to=51.5235,-0.158"))).json();
    expect(down).toEqual({ status: "unavailable", options: [], departure: null });
  });

  describe("a later departure", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    const stubTfl = (echo: string | null) => {
      const asked: string[] = [];
      vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
        const href = String(input);
        asked.push(href);
        if (href.includes("mode=walking&")) return Response.json(walking);
        return Response.json({ ...transit, searchCriteria: echo ? { dateTime: echo, dateTimeType: "Departing" } : undefined });
      }));
      return asked;
    };

    it("drops the rides, keeping the walk, when TfL answers for a time it was not asked", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-11-15T19:00:00Z"));
      stubTfl("2026-11-15T19:00:00");
      const { GET } = await import("@/app/api/leg-options/route");
      const body = await (await GET(url("from=51.5145,-0.1318&to=51.5235,-0.158&depart=2026-11-15T21:30:00Z"))).json();
      expect(body.departure).toBeNull();
      expect(body.options.map((option: { id: string }) => option.id)).toEqual(["walk"]);
    });

    it("treats a departure already past as now, and refuses one unreadable or over a day ahead", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-11-15T19:00:00Z"));
      const asked = stubTfl(null);
      const { GET } = await import("@/app/api/leg-options/route");
      const past = await (await GET(url("from=51.5145,-0.1318&to=51.5235,-0.158&depart=2026-11-15T18:00:00Z"))).json();
      expect(past.departure).toEqual({ basis: "now" });
      expect(asked.every((href) => !new URL(href).searchParams.has("time"))).toBe(true);
      for (const depart of ["tonight", "2026-11-16T20:00:00Z"]) {
        const response = await GET(url(`from=51.5145,-0.1318&to=51.5235,-0.158&depart=${depart}`));
        expect(response.status).toBe(400);
      }
    });
  });

  it("refuses points that are not lat,lng", async () => {
    const { GET } = await import("@/app/api/leg-options/route");
    for (const query of ["from=51.5&to=51.5,-0.1", "from=a,b&to=51.5,-0.1", "from=51.5,-0.1,9&to=51.5,-0.1", "to=51.5,-0.1"]) {
      const response = await GET(url(query));
      expect(response.status).toBe(400);
      expect((await response.json()).code).toBe("INVALID_REQUEST");
    }
  });
});
