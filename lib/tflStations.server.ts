import "server-only";

// The nearest stations to a pub, from the bundled station pack.
//
// The last-train route used to ask TfL's station search for each pub's point.
// A search that TfL holds no copy of takes longer than the route may wait, so
// most first views of a pub had no times. The pack answers at once, and one
// station's timetable then serves every pub near it.
//
// The answer must stay the one TfL's search gives: the same stations, in the
// same order, with the same distance. The pack is a dated copy and no job
// rebuilds it. `data/freshness_registry.json` reports its age, and a person
// runs `npm run build:tfl-rail-stations` when TfL changes a station or a line.

import pack from "@/data/tfl_rail_stations.json";
import { coarsenViewerPoint } from "@/lib/geo";
import { haversineMeters } from "@/lib/greatCircle.mjs";

const STATION_RADIUS_M = 1500;
// lib/stationWalkAccess picks the shortest street walk among the first few.
const STATION_CANDIDATES = 5;
// TfL measures on a sphere of radius 6,376.5 km and lib/greatCircle on 6,371 km.
// TfL's figure ranks the stations and is the distance the card prints.
const TFL_DISTANCE_SCALE = 6376.5 / 6371;

export type TflStation = (typeof pack.stations)[number] & { distance: number };

/** Every station, nearest first, measured from the rounded point as TfL was asked. */
function stationsByDistance(point: { lat: number; lng: number }): TflStation[] {
  const from = coarsenViewerPoint(point);
  return pack.stations
    .map((station) => ({
      ...station,
      distance: haversineMeters(from.lat, from.lng, station.lat, station.lon) * TFL_DISTANCE_SCALE,
    }))
    .sort((a, b) => a.distance - b.distance);
}

/** The stations within reach of a point, nearest first. */
export function nearestTflStations(point: { lat: number; lng: number }): TflStation[] {
  return stationsByDistance(point)
    .filter((station) => station.distance <= STATION_RADIUS_M)
    .slice(0, STATION_CANDIDATES);
}

/** The nearest station at any distance, for a point with no station in reach. */
export function nearestTflStationAtAnyDistance(point: { lat: number; lng: number }): TflStation {
  return stationsByDistance(point)[0]!;
}
