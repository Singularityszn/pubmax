// Build data/line_crawls.json: each line's stations and the order trains call at them.
//
// The pub crawl pages at /routes/{line} read it. TfL gives the London lines.
// OpenStreetMap route relations give the Manchester, Liverpool and Glasgow
// networks, because no operator feed we hold states their stop order.
// A failed read or an unnamed stop stops the run and writes nothing.
//
// Run: npm run build:line-crawls   (about one minute)

import { writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { openDataSourceUrl } from "../lib/harvest/sourcePolicy.ts";

const OUT_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "data", "line_crawls.json");
const USER_AGENT = "PubMaxxing/1.0 (+https://pubmaxxing.com)";
const DELAY_MS = 2_500;

// Two lines are too short for a crawl: Waterloo & City has two stations and Liberty has three.
const LONDON = [
  ["bakerloo", "Bakerloo Line"], ["central", "Central Line"], ["circle", "Circle Line"], ["district", "District Line"],
  ["hammersmith-city", "Hammersmith & City Line"], ["jubilee", "Jubilee Line"], ["metropolitan", "Metropolitan Line"],
  ["northern", "Northern Line"], ["piccadilly", "Piccadilly Line"], ["victoria", "Victoria Line"],
  ["elizabeth", "Elizabeth Line"], ["dlr", "DLR"], ["lioness", "Lioness Line"], ["mildmay", "Mildmay Line"],
  ["suffragette", "Suffragette Line"], ["weaver", "Weaver Line"], ["windrush", "Windrush Line"],
];
// One direction of each service, read from OpenStreetMap on 31 Dec 2026.
const RELATIONS = [
  { slug: "manchester-metrolink", name: "Manchester Metrolink", city: "manchester", ids: [64307, 65667, 180999, 1380620, 9332228, 9427381, 9446632, 10872307] },
  { slug: "merseyrail", name: "Merseyrail", city: "liverpool", ids: [287295, 287847, 287848, 287849, 287850, 14095866, 14097264] },
  { slug: "glasgow-subway", name: "Glasgow Subway", city: "glasgow", ids: [225658] },
];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const round = (value) => Math.round(value * 1e5) / 1e5;

async function getJson(url, init = {}) {
  const response = await fetch(url, {
    ...init, headers: { accept: "application/json", "user-agent": USER_AGENT, ...init.headers },
    redirect: "error", signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return response.json();
}

function londonName(name) {
  return name.replace(/&amp;/g, "&")
    .replace(/ (Underground|DLR|Rail) Station$/, "").replace(/^New Cross Station$/, "New Cross")
    .replace(/ \((?:H&C Line|Circle Line|London|Dist&Picc Line|Bakerloo|Central|Berks|for [^)]+)\)(?:-Underground)?$/, "")
    .replace(/^London (?=Euston|Paddington|Liverpool Street)/, "");
}

/** Stations once each, and every route as positions in that list. */
function network(base, routes) {
  const stations = [];
  const at = new Map();
  const ordered = routes.map((stops) => stops.map((stop) => {
    if (!stop.name) throw new Error(`${base.slug}: a stop has no name`);
    if (!at.has(stop.name)) {
      at.set(stop.name, stations.length);
      stations.push({ name: stop.name, lat: round(stop.lat), lng: round(stop.lng) });
    }
    return at.get(stop.name);
  }).filter((position, i, all) => position !== all[i - 1]));
  if (!ordered.length || ordered.some((route) => route.length < 5)) throw new Error(`${base.slug}: a route is too short`);
  return { ...base, stations, routes: ordered };
}

const lines = [];
for (const [id, name] of LONDON) {
  const data = await getJson(openDataSourceUrl("tfl-unified-api", `/Line/${id}/Route/Sequence/outbound?excludeCrowding=true`).href);
  const points = new Map(data.stopPointSequences.flatMap(({ stopPoint }) => stopPoint)
    .map((stop) => [stop.stationId ?? stop.id, { name: londonName(stop.name), lat: stop.lat, lng: stop.lon }]));
  let routes = data.orderedLineRoutes.map(({ naptanIds }) => naptanIds.map((stop) => {
    const point = points.get(stop);
    if (!point) throw new Error(`${id}: ${stop} has no point`);
    return point;
  }));
  // The crawl is the loop, so the branch to Hammersmith stays off it.
  if (id === "circle") routes = routes.map((stops) => stops.slice(stops.findIndex((stop) => stop.name === "Edgware Road")));
  // Trains reach Terminal 4 from Hatton Cross and leave it by Terminals 2 & 3, so the service runs out and back round that loop.
  if (id === "piccadilly") {
    // These trains call at Turnham Green early in the morning and late at night only, so a crawl cannot use it.
    routes = routes.map((stops) => stops.filter(({ name }) => name !== "Turnham Green"));
    routes = routes.map((stops) => {
      if (stops[0].name !== "Heathrow Terminal 4") return stops;
      const [terminal4, , ...inland] = stops;
      return [...inland.toReversed(), terminal4, ...stops.slice(1)];
    });
    if (!routes.some((stops) => stops[0].name === "Cockfosters")) throw new Error("piccadilly: the Terminal 4 loop is gone");
  }
  lines.push(network({ slug: name === "DLR" ? "dlr" : name.toLowerCase().replace(/ & /g, "-and-").replace(/ /g, "-"), name, city: "london" }, routes));
  await sleep(DELAY_MS);
}

const query = `[out:json][timeout:50];relation(id:${RELATIONS.flatMap(({ ids }) => ids).join(",")});out body;node(r);out body;`;
const { elements } = await getJson(openDataSourceUrl("osm-overpass-train-lines", "/api/interpreter").href, { method: "POST", body: new URLSearchParams({ data: query }) });
const nodes = new Map(elements.filter(({ type }) => type === "node").map((node) => [node.id, node]));
const relations = new Map(elements.filter(({ type }) => type === "relation").map((relation) => [relation.id, relation]));
for (const { ids, ...base } of RELATIONS) {
  lines.push(network(base, ids.map((id) => {
    const relation = relations.get(id);
    if (!relation) throw new Error(`${base.slug}: relation ${id} is gone`);
    return relation.members.filter(({ type, role }) => type === "node" && role.startsWith("stop")).map(({ ref }) => {
      const node = nodes.get(ref);
      return { name: node?.tags?.name, lat: node?.lat, lng: node?.lon };
    });
  })));
}

await writeFile(OUT_PATH, `${JSON.stringify({
  _provenance: {
    london: "Transport for London Unified API, /Line/{id}/Route/Sequence. Powered by TfL Open Data. Contains OS data © Crown copyright and database rights 2016 and Geomni UK Map data © and database rights [2019].",
    elsewhere: "OpenStreetMap route relations. © OpenStreetMap contributors, ODbL-1.0.",
  },
  fetchedOn: new Date().toISOString().slice(0, 10),
  lines,
})}\n`);
for (const { slug, stations, routes } of lines) console.log(slug, stations.length, "stations", routes.length, "routes");
