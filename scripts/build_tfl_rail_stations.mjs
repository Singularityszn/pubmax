// Build data/tfl_rail_stations.json: every Tube, DLR, Elizabeth line and
// Overground station with its point and the rail lines that serve it.
//
// lib/tflStations.server.ts picks a pub's nearest stations from this pack, so
// the last-train route does not ask TfL's slow station search for each pub.
// Times are never stored here: the route reads them live.
//
// Source: the `tfl-unified-api` row in lib/harvest/transportSources.ts. A failed
// read, a search that gives no station or a list that lost a station stops the
// run and writes nothing. No job runs this: data/freshness_registry.json
// reports the pack's age.
//
// Run: node scripts/build_tfl_rail_stations.mjs [--dry-run] [--drop=<id>,<id>]
// A run makes about 490 reads, 2.5 seconds apart, and takes about 25 minutes.
// --drop names the station ids that TfL has removed. A person checks each one
// at TfL first. Then paste the printed count and content hash into
// __tests__/lastTrainServer.test.ts.

import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { openDataSourceUrl } from "../lib/harvest/sourcePolicy.ts";

const OUT_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "data", "tfl_rail_stations.json");
// The modes and stop types that the last-train route has always searched.
const MODES = ["tube", "dlr", "elizabeth-line", "overground"];
const STOP_TYPES = new Set(["NaptanMetroStation", "NaptanRailStation"]);
// TfL lists bus routes on some station records. The card is about trains, so a
// record keeps its rail lines only. National Rail lines stay: the route reads
// their status for the disruption warning.
const LINE_MODES = new Set([...MODES, "national-rail"]);
const DELAY_MS = 2_500;
const TIMEOUT_MS = 30_000;
const RETRY_PAUSE_MS = 65_000;
const MAX_ATTEMPTS = 5;
// A station that left TfL's answers is a TfL fault until a person names it here.
const DROP = new Set(
  (process.argv.find((arg) => arg.startsWith("--drop="))?.slice("--drop=".length) ?? "").split(",").filter(Boolean),
);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// TfL answers 429 when a keyless caller passes its limit for the minute. Wait
// for the next minute, a few times, so one such answer does not lose a long run.
async function getJson(pathAndQuery, attempt = 1) {
  const url = openDataSourceUrl("tfl-unified-api", pathAndQuery);
  let status = 0;
  try {
    const response = await fetch(url.href, {
      headers: { accept: "application/json", "user-agent": "PubMaxxing/1.0 (+https://pubmaxxing.com)" },
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    status = response.status;
    if (response.ok) return await response.json();
  } catch (error) {
    if (attempt >= MAX_ATTEMPTS) throw error;
  }
  const retry = status === 0 || status === 429 || status >= 500;
  if (!retry || attempt >= MAX_ATTEMPTS) throw new Error(`TfL ${status} for ${url.pathname}`);
  await sleep(RETRY_PAUSE_MS);
  return getJson(pathAndQuery, attempt + 1);
}

function stationRecord(stop) {
  const lineModeGroups = (stop.lineModeGroups ?? [])
    .filter((group) => LINE_MODES.has(group.modeName))
    .map((group) => ({ modeName: group.modeName, lineIdentifier: group.lineIdentifier }));
  const railLineIds = new Set(lineModeGroups.flatMap((group) => group.lineIdentifier ?? []));
  const lines = (stop.lines ?? [])
    .filter((line) => railLineIds.has(line.id))
    .map((line) => ({ id: line.id, name: line.name }));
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

// TfL's line lists and its station search do not hold the same records. At
// some stations the search gives another record of the station (Bushey), and
// at some it leaves a second record out (Clapham Junction). The route used
// the search until now, so the pack holds what the search gives: one search
// at the point of every record on the line lists. Records of one station can
// stand more than 200 m apart (Seven Sisters), so none is skipped.
async function stationsTheSearchGives(listed) {
  const stations = new Map();
  let searched = 0;
  for (const stop of [...listed.values()].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    await sleep(DELAY_MS);
    const search = await getJson(
      `/StopPoint?lat=${stop.lat}&lon=${stop.lon}&stopTypes=${[...STOP_TYPES].join(",")}&radius=200&modes=${MODES.join(",")}`,
    );
    const found = search.stopPoints ?? [];
    if (found.length === 0 && !DROP.has(stop.id)) {
      throw new Error(`TfL's search at ${stop.id} gave no station. Check TfL, then pass --drop=${stop.id}.`);
    }
    for (const record of found) stations.set(record.id, stationRecord(record));
    searched += 1;
    if (searched % 50 === 0) console.log(`${searched} of ${listed.size} searches`);
  }
  return stations;
}

async function committedStationIds() {
  return JSON.parse(await readFile(OUT_PATH, "utf8")).stations.map((station) => station.id);
}

async function main() {
  const lines = await getJson(`/Line/Mode/${MODES.join(",")}`);
  if (!Array.isArray(lines) || lines.length === 0) throw new Error("TfL listed no lines");
  const listed = new Map();
  for (const line of lines) {
    await sleep(DELAY_MS);
    const stops = await getJson(`/Line/${encodeURIComponent(line.id)}/StopPoints`);
    if (!Array.isArray(stops) || stops.length === 0) throw new Error(`TfL listed no stations for ${line.id}`);
    for (const stop of stops) {
      if (!STOP_TYPES.has(stop.stopType)) continue;
      if (!Number.isFinite(stop.lat) || !Number.isFinite(stop.lon)) throw new Error(`TfL station ${stop.id} has no point`);
      listed.set(stop.id, { id: stop.id, lat: stop.lat, lon: stop.lon });
    }
  }
  const stations = await stationsTheSearchGives(listed);
  const onlyListed = [...listed.keys()].filter((id) => !stations.has(id));
  const onlySearched = [...stations.keys()].filter((id) => !listed.has(id));
  const before = await committedStationIds();
  const removed = before.filter((id) => !stations.has(id));
  const added = [...stations.keys()].filter((id) => !before.includes(id));
  console.log(`${listed.size} records on the line lists, one search at each`);
  console.log(`on a line list, not in the search, left out: ${onlyListed.join(", ") || "none"}`);
  console.log(`in the search, on no line list, kept: ${onlySearched.join(", ") || "none"}`);
  console.log(`added: ${added.join(", ") || "none"}. removed: ${removed.join(", ") || "none"}`);
  const lost = removed.filter((id) => !DROP.has(id));
  if (lost.length > 0) {
    throw new Error(`Stations of the committed pack are gone: ${lost.join(", ")}. Check TfL, then pass --drop=${lost.join(",")}.`);
  }
  const pack = {
    _provenance: {
      source: "Transport for London Unified API (https://api.tfl.gov.uk), /StopPoint station search at each station of /Line/{id}/StopPoints",
      licence: "Powered by TfL Open Data. Contains OS data © Crown copyright and database rights 2016 and Geomni UK Map data © and database rights [2019].",
      modes: MODES,
      stopTypes: [...STOP_TYPES],
      lineModes: [...LINE_MODES],
      lines: lines.map((line) => line.id).sort(),
      builder: "scripts/build_tfl_rail_stations.mjs",
    },
    // data/freshness_registry.json reads this day to report the pack's age.
    fetchedOn: new Date().toISOString().slice(0, 10),
    stations: [...stations.values()].sort((a, b) => (a.id < b.id ? -1 : 1)),
  };
  // Every field of every station, in order: a moved point or a lost line changes it.
  const contentHash = createHash("sha256").update(JSON.stringify(pack.stations)).digest("hex");
  console.log(`${pack.stations.length} stations on ${lines.length} lines, content hash ${contentHash}`);
  if (process.argv.includes("--dry-run")) return;
  await writeFile(OUT_PATH, `${JSON.stringify(pack)}\n`);
}

await main();
