// Build data/tfl_rail_stations.json: every Tube, DLR, Elizabeth line and
// Overground station with its point and the lines that serve it.
//
// lib/tflStations.server.ts picks a pub's nearest stations from this pack, so
// the last-train route does not ask TfL's slow station search for each pub.
// Times are never stored here: the route reads them live.
//
// Source: the `tfl-unified-api` row in lib/harvest/sourceRegistry.ts. A failed
// read or a thin answer stops the run and writes nothing.
//
// Run: node scripts/build_tfl_rail_stations.mjs [--dry-run]

import { writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { openDataSourceUrl } from "../lib/harvest/sourcePolicy.ts";

const OUT_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "data", "tfl_rail_stations.json");
// The modes and stop types that the last-train route has always searched.
const MODES = ["tube", "dlr", "elizabeth-line", "overground"];
const STOP_TYPES = new Set(["NaptanMetroStation", "NaptanRailStation"]);
const DELAY_MS = 1_500;
const MIN_STATIONS = 350;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function getJson(pathAndQuery) {
  const url = openDataSourceUrl("tfl-unified-api", pathAndQuery);
  const response = await fetch(url.href, {
    headers: { accept: "application/json", "user-agent": "PubMaxxing/1.0 (+https://pubmaxxing.com)" },
    redirect: "error",
  });
  if (!response.ok) throw new Error(`TfL ${response.status} for ${url.pathname}`);
  return response.json();
}

function stationRecord(stop) {
  const lines = (stop.lines ?? []).map((line) => ({ id: line.id, name: line.name }));
  const lineModeGroups = (stop.lineModeGroups ?? []).map((group) => ({
    modeName: group.modeName,
    lineIdentifier: group.lineIdentifier,
  }));
  const complete =
    typeof stop.id === "string" &&
    typeof stop.commonName === "string" &&
    Number.isFinite(stop.lat) &&
    Number.isFinite(stop.lon) &&
    lines.length > 0 &&
    lines.every((line) => typeof line.id === "string" && typeof line.name === "string") &&
    lineModeGroups.every((group) => typeof group.modeName === "string" && Array.isArray(group.lineIdentifier));
  if (!complete) throw new Error(`TfL station ${stop.id ?? "(no id)"} is missing a field`);
  return { id: stop.id, commonName: stop.commonName, lat: stop.lat, lon: stop.lon, lines, lineModeGroups };
}

// TfL files two records under one station code at a few interchanges, and its
// station search answers with one of them. The route used that search until
// now, so the pack keeps the record the search still gives.
async function dropStationsTheSearchOmits(stations, stationCodes) {
  const byCode = Map.groupBy(stations.values(), (station) => stationCodes.get(station.id));
  for (const [icsCode, group] of byCode) {
    if (icsCode === undefined || group.length < 2) continue;
    await sleep(DELAY_MS);
    const { lat, lon } = group[0];
    const search = await getJson(
      `/StopPoint?lat=${lat}&lon=${lon}&stopTypes=${[...STOP_TYPES].join(",")}&radius=200&modes=${MODES.join(",")}`,
    );
    const listed = new Set((search.stopPoints ?? []).map((stop) => stop.id));
    if (!group.some((station) => listed.has(station.id))) throw new Error(`TfL's search lists no station for code ${icsCode}`);
    for (const station of group) if (!listed.has(station.id)) stations.delete(station.id);
  }
}

async function main() {
  const lines = await getJson(`/Line/Mode/${MODES.join(",")}`);
  if (!Array.isArray(lines) || lines.length === 0) throw new Error("TfL listed no lines");
  const stations = new Map();
  const stationCodes = new Map();
  for (const line of lines) {
    await sleep(DELAY_MS);
    const stops = await getJson(`/Line/${encodeURIComponent(line.id)}/StopPoints`);
    if (!Array.isArray(stops) || stops.length === 0) throw new Error(`TfL listed no stations for ${line.id}`);
    for (const stop of stops) {
      if (!STOP_TYPES.has(stop.stopType)) continue;
      stations.set(stop.id, stationRecord(stop));
      stationCodes.set(stop.id, stop.icsCode);
    }
  }
  await dropStationsTheSearchOmits(stations, stationCodes);
  if (stations.size < MIN_STATIONS) throw new Error(`Expected ${MIN_STATIONS} stations or more, TfL listed ${stations.size}`);
  const pack = {
    _provenance: {
      source: "Transport for London Unified API (https://api.tfl.gov.uk), /Line/{id}/StopPoints",
      licence: "Powered by TfL Open Data. Contains OS data © Crown copyright and database rights 2016 and Geomni UK Map data © and database rights [2019].",
      modes: MODES,
      stopTypes: [...STOP_TYPES],
      lines: lines.map((line) => line.id).sort(),
      fetchedOn: new Date().toISOString().slice(0, 10),
      builder: "scripts/build_tfl_rail_stations.mjs",
    },
    stations: [...stations.values()].sort((a, b) => (a.id < b.id ? -1 : 1)),
  };
  console.log(`${pack.stations.length} stations on ${lines.length} lines`);
  if (process.argv.includes("--dry-run")) return;
  await writeFile(OUT_PATH, `${JSON.stringify(pack)}\n`);
}

await main();
