import { describe, expect, it } from "vitest";
import {
  estimateSun,
  timelineFromStates,
  indexSunBuildings,
  OPENMAPTILES_DEFAULT_HEIGHT_M,
  shadowDiscLoaded,
  sunBuildingFromTile,
  prepareSunSurroundings,
  segmentAt,
  sunHeadline,
  sunSkyNote,
  sunStateAt,
  type LngLat,
  type SunBuilding,
} from "@/lib/sunChaser";

// Trafalgar Square, near enough central London for the reference values.
const LONDON: LngLat = [-0.1278, 51.5074];

// Reference values from the NOAA solar calculator equations (no refraction),
// worked independently of SunCalc. SunCalc agrees to within a quarter degree.

/** A box `width` by `depth` metres whose near edge is `distance` metres from the pub along a bearing. */
function box(bearingDeg: number, distance: number, heightM: number | null, width = 40, depth = 10): SunBuilding {
  const cosLat = Math.cos((LONDON[1] * Math.PI) / 180);
  const toLngLat = (x: number, y: number): LngLat => [
    LONDON[0] + x / (111_320 * cosLat),
    LONDON[1] + y / 110_540,
  ];
  const b = (bearingDeg * Math.PI) / 180;
  const along = { x: Math.sin(b), y: Math.cos(b) };
  const across = { x: Math.cos(b), y: -Math.sin(b) };
  const corner = (d: number, w: number) => toLngLat(along.x * d + across.x * w, along.y * d + across.y * w);
  return {
    rings: [[corner(distance, -width / 2), corner(distance, width / 2), corner(distance + depth, width / 2), corner(distance + depth, -width / 2)]],
    heightM,
  };
}

/** The pub's own footprint, with the mapped point inside it. */
const OWN_PUB = box(0, -6, 12, 12, 12);
const JUNE_NOON = new Date("2026-06-21T12:00:00Z");

function stateWith(buildings: SunBuilding[], at: Date) {
  const surroundings = prepareSunSurroundings(LONDON, [OWN_PUB, ...buildings]);
  expect(surroundings).not.toBeNull();
  return sunStateAt(surroundings!, at);
}

describe("shadow test", () => {
  it("is in shade behind a tall block to the south at noon", () => {
    expect(stateWith([box(180, 10, 40)], JUNE_NOON)).toBe("shade");
  });

  it("answers unknown, never sun, when a building with no height stands in the ray", () => {
    expect(stateWith([box(180, 10, null)], JUNE_NOON)).toBe("unknown");
    expect(stateWith([box(0, 10, null)], JUNE_NOON)).toBe("sun");
  });
});

describe("timeline and words", () => {
  // A 15 m block 15 m to the west: sun at lunch, shade as the sun swings west.
  const westBlock = box(270, 15, 15, 60);
  const from = new Date("2026-06-21T12:00:00Z");

  it("says when the sun leaves the garden, and when it comes back", () => {
    const estimate = estimateSun({ point: LONDON, hasRecordedOutdoorSpace: true, buildings: [OWN_PUB, westBlock], from });
    expect(estimate.kind).toBe("estimate");
    expect(sunHeadline(estimate, from, true)).toMatch(/^Garden likely in sun until \d\d:\d\d$/);
    if (estimate.kind !== "estimate") return;
    const inShade = new Date((estimate.timeline.segments[0]?.end.getTime() ?? 0) + 10 * 60_000);
    expect(sunHeadline(estimate, inShade, false)).toMatch(/^Garden likely in shade at \d\d:\d\d\. Sun likely from|^Garden likely in shade at \d\d:\d\d, and no sun likely before/);
  });

  it("does not skip unknown heights to promise a later sunny stretch", () => {
    const start = new Date("2026-10-31T12:00:00Z");
    const timeline = timelineFromStates((ms) => {
      const minutes = (ms - start.getTime()) / 60_000;
      return minutes < 30 ? "shade" : minutes < 60 ? "unknown" : "sun";
    }, start);
    expect(sunHeadline({ kind: "estimate", timeline }, new Date("2026-10-31T12:15:00Z"), false)).toBe(
      "Garden likely in shade at 12:15. No sun estimate from 12:30.",
    );
    expect(sunHeadline({ kind: "estimate", timeline }, new Date("2026-10-31T13:10:00Z"), false)).toBe(
      "Garden likely in sun until at least 18:00",
    );
  });

  it("fails closed with no recorded garden or no building data", () => {
    const noGarden = estimateSun({ point: LONDON, hasRecordedOutdoorSpace: false, buildings: [OWN_PUB], from });
    expect(sunHeadline(noGarden, from, true)).toBe("No sun estimate: no recorded garden or outdoor seating.");
    for (const buildings of [null, [], [box(90, 400, 20)]]) {
      const noData = estimateSun({ point: LONDON, hasRecordedOutdoorSpace: true, buildings, from });
      expect(noData).toEqual({ kind: "no-estimate", reason: "no-building-data" });
      expect(sunHeadline(noData, from, true)).toBe("No sun estimate: no building heights loaded here.");
    }
  });

  it("adds the cloud half only for now, only for a sunny spot, and only for a known condition", () => {
    const readAt = Date.parse("2026-06-20T12:45:00Z");
    const now = readAt + 20 * 60_000;
    const read = (condition: string) => ({ condition, observedAtMs: readAt });
    expect(sunSkyNote("sun", true, read("Cloudy"), now)).toBe("Sunny spot, but some cloud at 13:45 (Open-Meteo reading).");
    expect(sunSkyNote("sun", true, read("Clear"), now)).toBeNull();
    expect(sunSkyNote("sun", false, read("Cloudy"), now)).toBeNull();
    expect(sunSkyNote("shade", true, read("Rain"), now)).toBeNull();
    expect(sunSkyNote("sun", true, null, now)).toBeNull();
    expect(sunSkyNote("sun", true, read("Weather code 4"), now)).toBeNull();
  });
});

describe("review fixes: what the basemap really serves", () => {
  // The basemap's building features carry render_height, render_min_height,
  // colour and hide_3d, and nothing else (OpenFreeMap planet tiles, Oct 2026).
  const rings = box(180, 10, 0).rings;

  it("reads the OpenMapTiles fill-in height as unknown, and a real height as itself", () => {
    expect(OPENMAPTILES_DEFAULT_HEIGHT_M).toBe(5);
    expect(sunBuildingFromTile({ render_height: 5, render_min_height: 0, colour: "#e0d7cb" }, rings)?.heightM).toBeNull();
    expect(sunBuildingFromTile({ render_min_height: 0 }, rings)?.heightM).toBeNull();
    expect(sunBuildingFromTile({ render_height: 26, render_min_height: 0 }, rings)?.heightM).toBe(26);
    expect(sunBuildingFromTile({ render_height: 40, render_min_height: 12 }, rings)?.baseM).toBe(12);
  });

  it("gives no estimate for a pub whose shadow disc runs past the loaded area", () => {
    const area = { west: LONDON[0] - 0.01, south: LONDON[1] - 0.01, east: LONDON[0] + 0.01, north: LONDON[1] + 0.01 };
    expect(shadowDiscLoaded(LONDON, area)).toBe(true);
    const edge = { ...area, east: LONDON[0] + 0.002 };
    expect(shadowDiscLoaded(LONDON, edge)).toBe(false);
    const estimate = estimateSun({ point: LONDON, hasRecordedOutdoorSpace: true, buildings: [OWN_PUB], from: JUNE_NOON, loadedArea: edge });
    expect(estimate).toEqual({ kind: "no-estimate", reason: "edge-of-view" });
    expect(sunHeadline(estimate, JUNE_NOON, true)).toBe("No sun estimate: move the map so this pub is not at its edge.");
  });

  it("hands each pub only the buildings a shadow could reach", () => {
    const near = box(180, 50, 20);
    const far = box(90, 2_000, 20);
    const index = indexSunBuildings([OWN_PUB, near, far]);
    const found = index.near(LONDON);
    expect(found).toContain(near);
    expect(found).toContain(OWN_PUB);
    expect(found).not.toContain(far);
  });
});

describe("device check: two changes inside one half-hour step", () => {
  it("never carries sun past sunset when shade, sun and sunset fall in one step", () => {
    // Shade until 20:05, a gap of sun until 20:15, then the sun sets: all three
    // inside the 20:00 to 20:30 step. The 20:30 sample says set, and so must the timeline.
    const from = Date.parse("2026-06-20T15:30:00Z");
    const shadeEnds = Date.parse("2026-06-20T20:05:00Z");
    const sunsetAt = Date.parse("2026-06-20T20:15:00Z");
    const stateAt = (ms: number) => (ms >= sunsetAt ? "set" : ms >= shadeEnds ? "sun" : "shade");
    const timeline = timelineFromStates(stateAt, new Date(from));
    expect(timeline.segments.map((s) => [s.state, s.start.toISOString().slice(11, 16), s.end.toISOString().slice(11, 16)])).toEqual([
      ["shade", "15:30", "20:05"],
      ["sun", "20:05", "20:15"],
      ["set", "20:15", "21:30"],
    ]);
    expect(segmentAt(timeline, new Date("2026-06-20T20:30:00Z"))?.state).toBe("set");
  });
});
