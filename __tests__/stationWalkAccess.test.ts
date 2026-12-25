import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { haversineMeters } from "@/lib/greatCircle.mjs";
import {
  cellKey,
  chooseByStreetWalk,
  parseStationWalkAccess,
  streetWalkMetres,
  type StationWalkAccess,
} from "@/lib/stationWalkAccess";

const ROOT = path.resolve(__dirname, "..");
const raw = JSON.parse(readFileSync(path.join(ROOT, "data", "station_walk_access.json"), "utf8"));

const FIXTURE: StationWalkAccess = {
  stations: [
    { name: "Tottenham Court Road", lat: 51.516211, lng: -0.13111 },
    { name: "Leicester Square", lat: 51.511291, lng: -0.128242 },
  ],
  cells: { "51.514,-0.132": [[0, 458], [1, 489]] },
};

describe("streetWalkMetres", () => {
  it("answers the street walk for a covered point and a station TfL agrees on", () => {
    // TfL's hub point for the station is not ours; 60 m apart is the same station.
    expect(streetWalkMetres({ lat: 51.514, lng: -0.132 }, { lat: 51.5167, lng: -0.1305 }, FIXTURE)).toBe(458);
  });

  it("looks a raw point up on the grid the browser rounds to", () => {
    expect(cellKey(51.51404, -0.13196)).toBe("51.514,-0.132");
    expect(streetWalkMetres({ lat: 51.51404, lng: -0.13196 }, FIXTURE.stations[1]!, FIXTURE)).toBe(489);
  });
});

describe("chooseByStreetWalk on the committed table", () => {
  const access = parseStationWalkAccess(raw);
  const ours = (name: string) => {
    const station = access.stations.find((s) => s.name === name);
    if (!station) throw new Error(`no ${name} in the table`);
    // TfL's hub point is never exactly ours: a few metres off.
    return { id: name, commonName: `${name} Underground Station`, lat: station.lat + 0.0002, lon: station.lng };
  };

  it("passes over TfL's first when the cell leaves it out as a longer walk", () => {
    // 51.485,-0.142: Battersea Power Station is the nearer straight line, but
    // across the Thames; the cell keeps Pimlico at 1,090 m and drops it.
    const from = { lat: 51.485, lng: -0.142 };
    const batterseaPowerStation = ours("Battersea Power Station");
    const pimlico = ours("Pimlico");
    expect(streetWalkMetres(from, { lat: batterseaPowerStation.lat, lng: batterseaPowerStation.lon }, access)).toBeNull();
    expect(chooseByStreetWalk(from, [batterseaPowerStation, pimlico], access)).toBe(pimlico);
  });

  it("never hands one station's walk to its neighbour inside the match radius", () => {
    // 51.502,-0.076: the cell keeps Tower Gateway (1,096 m) but not Tower Hill,
    // 159 m away. Tower Hill must not borrow the DLR station's walk.
    const from = { lat: 51.502, lng: -0.076 };
    const towerHill = ours("Tower Hill");
    const towerGateway = ours("Tower Gateway");
    const londonBridge = ours("London Bridge");
    const bermondsey = ours("Bermondsey");
    expect(streetWalkMetres(from, { lat: towerHill.lat, lng: towerHill.lon, name: towerHill.commonName }, access)).toBeNull();
    expect(chooseByStreetWalk(from, [towerHill, londonBridge, bermondsey, towerGateway], access)).toBe(towerGateway);
  });
});

describe("parseStationWalkAccess", () => {
  it("keeps a station's entrances and refuses a malformed door", () => {
    const station = FIXTURE.stations[0]!;
    expect(
      parseStationWalkAccess({ stations: [{ ...station, entrances: [[51.5, -0.13]] }], cells: {} }).stations[0],
    ).toEqual({ ...station, entrances: [[51.5, -0.13]] });
    expect(
      parseStationWalkAccess({ stations: [{ ...station, entrances: [[51.5]] }], cells: {} }).stations,
    ).toEqual([]);
    expect(parseStationWalkAccess({ stations: [{ ...station, entrances: [] }], cells: {} }).stations).toEqual([]);
  });
});

describe("data/station_walk_access.json", () => {
  const access = parseStationWalkAccess(raw);

  it("never holds a street walk shorter than the straight line to where it ends, nor past its cap", () => {
    for (const [key, walks] of Object.entries(access.cells)) {
      const [lat, lng] = key.split(",").map(Number) as [number, number];
      let previous = 0;
      for (const [index, metres] of walks) {
        const station = access.stations[index]!;
        const ends = station.entrances ?? [[station.lat, station.lng]];
        const straight = Math.min(...ends.map(([eLat, eLng]) => haversineMeters(lat, lng, eLat, eLng)));
        expect(metres + 1).toBeGreaterThanOrEqual(straight);
        expect(metres).toBeLessThanOrEqual(raw.maxWalkMetres);
        expect(metres).toBeGreaterThanOrEqual(previous);
        previous = metres;
      }
    }
  });
});
