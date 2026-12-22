// The street tiles of the opening London map, without what the map never draws.
//
//   npm run build:opening-street-tiles
//
// OpenFreeMap's zoom 12 tiles of central London hold points of interest, place
// names in some 80 languages and every road as separate short pieces. The two
// basemap styles draw none of that extra weight. This keeps each feature that a
// light or dark layer can draw at zoom 12, keeps the properties those layers
// read, joins road pieces of one look end to end, and gzips the result.
// lib/openingStreetTiles.ts serves the files and falls back to OpenFreeMap.
//
// Run it again when MAP_STYLES, the opening camera or the wide opening view
// changes, or to take newer streets.
import { createHash } from "node:crypto";
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

import { VectorTile } from "@mapbox/vector-tile";
import { featureFilter } from "@maplibre/maplibre-gl-style-spec";
import { PbfReader, PbfWriter } from "pbf";

import { MAP_STYLES } from "../lib/mapBasemapStyles.ts";

const ZOOM = 12;
// Every zoom 12 tile the opening view asks for between 320 and 1920 px wide.
const COLUMNS = [2045, 2048];
const ROWS = [1360, 1362];
// 4096 units span one tile, so 3 units are at most 0.75 px at zoom 12.99.
const TOLERANCE = 3;
const DIR = join(import.meta.dirname, "..", "public", "landing", "map-opening");
const PREFIX = `streets-${ZOOM}-`;

async function read(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response;
}

function namesIn(value, found = new Set()) {
  if (typeof value === "string") {
    found.add(value);
    for (const [, name] of value.matchAll(/\{([^}]+)\}/g)) found.add(name);
  } else if (value && typeof value === "object") {
    for (const child of Object.values(value)) namesIn(child, found);
  }
  return found;
}

/** Joins lines of one look that share an end, so the shared point is written once. */
function joinLines(lines) {
  const ends = new Map();
  const key = (point) => `${point.x},${point.y}`;
  const add = (line) => {
    for (const point of [line[0], line.at(-1)]) {
      const at = key(point);
      if (!ends.has(at)) ends.set(at, new Set());
      ends.get(at).add(line);
    }
  };
  lines.forEach(add);
  const used = new Set();
  const joined = [];
  for (const start of lines) {
    if (used.has(start)) continue;
    used.add(start);
    let line = start;
    for (let side = 0; side < 2; side += 1) {
      for (;;) {
        const tail = line.at(-1);
        const next = [...ends.get(key(tail))].find((candidate) => !used.has(candidate));
        if (!next) break;
        used.add(next);
        line = line.concat((key(next[0]) === key(tail) ? next : next.toReversed()).slice(1));
      }
      line = line.toReversed();
    }
    joined.push(line);
  }
  return joined;
}

function simplify(points, tolerance) {
  if (points.length < 3) return points;
  const keep = new Set([0, points.length - 1]);
  const spans = [[0, points.length - 1]];
  while (spans.length) {
    const [from, to] = spans.pop();
    const a = points[from];
    const dx = points[to].x - a.x;
    const dy = points[to].y - a.y;
    const length = dx * dx + dy * dy;
    let worst = tolerance;
    let at = 0;
    for (let index = from + 1; index < to; index += 1) {
      const px = points[index].x - a.x;
      const py = points[index].y - a.y;
      const along = length ? Math.max(0, Math.min(1, (px * dx + py * dy) / length)) : 0;
      const distance = Math.hypot(px - along * dx, py - along * dy);
      if (distance > worst) {
        worst = distance;
        at = index;
      }
    }
    if (at) {
      keep.add(at);
      spans.push([from, at], [at, to]);
    }
  }
  return points.filter((_, index) => keep.has(index));
}

const area = (ring) => ring.reduce((sum, point, index) => {
  const next = ring[(index + 1) % ring.length];
  return sum + point.x * next.y - next.x * point.y;
}, 0) / 2;

function commands(type, geometry) {
  const out = [];
  let x = 0;
  let y = 0;
  const zigzag = (value) => ((value << 1) ^ (value >> 31)) >>> 0;
  const move = (point) => {
    out.push(zigzag(point.x - x), zigzag(point.y - y));
    ({ x, y } = point);
  };
  for (const part of geometry) {
    const points = type === 3 ? part.slice(0, -1) : part;
    if (type === 1) {
      out.push((points.length << 3) | 1);
      points.forEach(move);
      continue;
    }
    out.push((1 << 3) | 1);
    move(points[0]);
    out.push(((points.length - 1) << 3) | 2);
    points.slice(1).forEach(move);
    if (type === 3) out.push((1 << 3) | 7);
  }
  return out;
}

function writeValue(value, pbf) {
  if (typeof value === "string") pbf.writeStringField(1, value);
  else if (typeof value === "boolean") pbf.writeBooleanField(7, value);
  else if (Number.isInteger(value)) pbf.writeSVarintField(6, value);
  else pbf.writeDoubleField(3, value);
}

function writeLayer({ name, features }, pbf) {
  const keys = [];
  const values = [];
  const index = (list, value) => {
    const at = list.indexOf(value);
    return at < 0 ? list.push(value) - 1 : at;
  };
  pbf.writeVarintField(15, 2);
  pbf.writeStringField(1, name);
  for (const { type, properties, geometry } of features) {
    pbf.writeMessage(2, (_, inner) => {
      inner.writePackedVarint(2, Object.entries(properties).flatMap(([key, value]) => [index(keys, key), index(values, value)]));
      inner.writeVarintField(3, type);
      inner.writePackedVarint(4, commands(type, geometry));
    });
  }
  for (const key of keys) pbf.writeStringField(3, key);
  for (const value of values) pbf.writeMessage(4, writeValue, value);
  pbf.writeVarintField(5, 4096);
}

function slim(bytes, styleLayers) {
  const tile = new VectorTile(new PbfReader(bytes));
  const out = new PbfWriter();
  for (const [name, layer] of Object.entries(tile.layers)) {
    const drawn = styleLayers.filter((candidate) => candidate["source-layer"] === name);
    if (!drawn.length) continue;
    if (layer.extent !== 4096) throw new Error(`${name}: extent ${layer.extent}`);
    const filters = drawn.map((candidate) => featureFilter(candidate.filter, `layers.${candidate.id}.filter`));
    const read = namesIn(drawn.map(({ filter, layout, paint }) => [filter, layout, paint]));
    const label = drawn.some(({ type }) => type === "symbol");
    const groups = new Map();
    for (let index = 0; index < layer.length; index += 1) {
      const feature = layer.feature(index);
      const { type, properties, id } = feature;
      if (!filters.some(({ filter }) => filter({ zoom: ZOOM }, { type, properties, id }))) continue;
      const kept = Object.fromEntries(Object.entries(properties).filter(([key]) => read.has(key)).sort());
      const look = `${type}${JSON.stringify(kept)}${label ? index : ""}`;
      if (!groups.has(look)) groups.set(look, { type, properties: kept, geometry: [] });
      groups.get(look).geometry.push(...feature.loadGeometry());
    }
    const features = [...groups.values()].map(({ type, properties, geometry }) => ({
      type,
      properties,
      geometry: type === 1
        ? geometry
        : (type === 2 && !label ? joinLines(geometry) : geometry)
          .map((part) => simplify(part, TOLERANCE))
          .filter((part) => type === 2 ? part.length > 1 : part.length > 3 && area(part) !== 0),
    })).filter(({ geometry }) => geometry.length);
    if (features.length) out.writeMessage(3, writeLayer, { name, features });
  }
  return out.finish();
}

const styles = await Promise.all(Object.values(MAP_STYLES).map(async (url) => (await read(url)).json()));
const styleLayers = styles.flatMap(({ layers }) => layers).filter((layer) =>
  layer["source-layer"] && Math.floor(layer.minzoom ?? 0) <= ZOOM && (layer.maxzoom ?? 24) > ZOOM);
const { tiles: [template] } = await (await read(styles[0].sources.openmaptiles.url)).json();

await mkdir(DIR, { recursive: true });
for (const file of await readdir(DIR)) if (file.startsWith(PREFIX)) await rm(join(DIR, file));
const hashes = {};
for (let x = COLUMNS[0]; x <= COLUMNS[1]; x += 1) {
  for (let y = ROWS[0]; y <= ROWS[1]; y += 1) {
    const url = template.replace("{z}", ZOOM).replace("{x}", x).replace("{y}", y);
    const source = new Uint8Array(await (await read(url)).arrayBuffer());
    const file = gzipSync(slim(source, styleLayers), { level: 9 });
    const name = `${x}-${y}`;
    hashes[name] = createHash("sha256").update(file).digest("hex").slice(0, 12);
    await writeFile(join(DIR, `${PREFIX}${name}.pbf.gz`), file);
    console.log(`${name}: ${gzipSync(source, { level: 6 }).length} to ${file.length} bytes`);
  }
}
await writeFile(join(import.meta.dirname, "..", "lib", "openingStreetTiles.json"), `${JSON.stringify(hashes, null, 2)}\n`);
