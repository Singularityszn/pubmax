/**
 * Stores the street path of every leg of the crawls we publish, so their route
 * is on the map at once and no live router has to answer.
 *
 *   npm run build:crawl-legs [-- --cache <folder>]
 *
 * It reads streets and paths from OpenStreetMap (ODbL) through the shared
 * Overpass client and finds the shortest walk between each pair of stops. It
 * never takes a ferry, a shopping centre corridor or a private way, and it
 * keeps to the street itself where the pavement is mapped beside it, so the
 * line does not hop from kerb to kerb.
 *
 * A leg is keyed by its rounded coordinates (lib/walkRoute legCacheKey). When a
 * pub moves, run this again: __tests__/curatedWalkLegs.test.ts names the gap.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { openDataSourceUrl } from "@/lib/harvest/sourcePolicy";
import { publishedCrawlStops } from "@/lib/publishedCrawlStops.server";
import { legCacheKey, stopPairs, type LngLat } from "@/lib/walkRoute";
import { tidyWalkPath } from "@/lib/walkRouteDraw";
import { fetchOverpass, writeJsonAtomic } from "./lib/overpassClient.mjs";

const OUT = "data/curated-walks/legs.json";
const OVERPASS = openDataSourceUrl("osm-crawl-streets", "/api/interpreter").href;
const METRES_PER_DEGREE = 111_320;
const cacheFlag = process.argv.indexOf("--cache");
const cacheDir = cacheFlag > 0 ? process.argv[cacheFlag + 1] : undefined;

type Way = { t: Record<string, string>; n: number[]; g: LngLat[] };
type Edge = { to: number; cost: number };
/** `doors` are the stops already put on this stretch of street. */
type Segment = { a: number; b: number; weight: number; snapCost: number; doors: number[] };

const NOT_A_WALK = new Set([
  "motorway", "motorway_link", "construction", "proposed", "razed", "abandoned", "platform",
  "corridor", "elevator", "raceway", "bus_guideway", "busway", "escape", "bridleway",
]);
const FOOT_ALLOWED = new Set(["yes", "designated", "permissive", "public"]);
const CLOSED_TO_WALKERS = new Set(["no", "private", "customers", "delivery", "permit"]);

/** How much longer a metre of this way counts, or null when nobody may walk it. */
function weightOf(tags: Record<string, string>): number | null {
  const kind = tags.highway ?? "";
  if (NOT_A_WALK.has(kind) || tags.indoor === "yes") return null;
  if (CLOSED_TO_WALKERS.has(tags.foot ?? "")) return null;
  if (CLOSED_TO_WALKERS.has(tags.access ?? "") && !FOOT_ALLOWED.has(tags.foot ?? "")) return null;
  if (tags.tunnel === "building_passage") return 1.6;
  if (tags.footway === "sidewalk" || tags.footway === "crossing") return 1.5;
  if (kind === "service") return 1.4;
  if (kind === "steps" || kind === "cycleway" || kind === "track") return 1.25;
  if (/^(trunk|primary)/.test(kind)) return 1.1;
  return 1;
}

function box(points: LngLat[]): string {
  const lngs = points.map(([lng]) => lng);
  const lats = points.map(([, lat]) => lat);
  const pad = Math.max(0.004, 0.15 * (Math.max(...lats) - Math.min(...lats)), 0.1 * (Math.max(...lngs) - Math.min(...lngs)));
  return [Math.min(...lats) - pad, Math.min(...lngs) - pad * 1.6, Math.max(...lats) + pad, Math.max(...lngs) + pad * 1.6]
    .map((value) => value.toFixed(5)).join(",");
}

async function readWays(id: string, points: LngLat[]): Promise<Way[]> {
  const file = cacheDir ? path.join(cacheDir, `${id}.json`) : null;
  if (file && existsSync(file)) return JSON.parse(readFileSync(file, "utf8")) as Way[];
  const raw = await fetchOverpass(`[out:json][timeout:90];way[highway](${box(points)});out geom qt;`, { endpoint: OVERPASS }) as {
    elements: { tags: Record<string, string>; nodes: number[]; geometry: { lon: number; lat: number }[] }[];
  };
  const ways = raw.elements.map((way) => ({ t: way.tags, n: way.nodes, g: way.geometry.map(({ lon, lat }): LngLat => [lon, lat]) }));
  if (cacheDir && file) {
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(file, JSON.stringify(ways));
  }
  return ways;
}

class StreetGraph {
  readonly edges = new Map<number, Edge[]>();
  readonly points = new Map<number, LngLat>();
  private readonly segments: Segment[] = [];
  private nextId = -1;
  private readonly lngMetres: number;

  constructor(ways: Way[]) {
    this.lngMetres = METRES_PER_DEGREE * Math.cos(((ways[0]?.g[0]?.[1] ?? 51.5) * Math.PI) / 180);
    for (const way of ways) {
      const weight = weightOf(way.t);
      if (weight === null) continue;
      const snapCost = (weight - 1) * 30;
      way.n.forEach((node, index) => {
        this.points.set(node, way.g[index]!);
        if (index === 0) return;
        const before = way.n[index - 1]!;
        this.join(before, node, weight);
        this.segments.push({ a: before, b: node, weight, snapCost, doors: [] });
      });
    }
  }

  metres(a: LngLat, b: LngLat): number {
    return Math.hypot((a[0] - b[0]) * this.lngMetres, (a[1] - b[1]) * METRES_PER_DEGREE);
  }

  private join(a: number, b: number, weight: number) {
    const cost = this.metres(this.points.get(a)!, this.points.get(b)!) * weight;
    for (const [from, to] of [[a, b], [b, a]] as const) {
      const list = this.edges.get(from);
      if (list) list.push({ to, cost });
      else this.edges.set(from, [{ to, cost }]);
    }
  }

  /** Put a stop on the street outside it. Both legs of a stop share this node. */
  snap(stop: LngLat, reachable: ReadonlySet<number>): { node: number; metres: number } {
    let best = Number.POSITIVE_INFINITY;
    let found: { segment: Segment; at: LngLat; metres: number } | null = null;
    for (const segment of this.segments) {
      const { a, b, snapCost } = segment;
      if (!reachable.has(a)) continue;
      const from = this.points.get(a)!;
      const to = this.points.get(b)!;
      if (Math.abs(from[1] - stop[1]) > 0.004 && Math.abs(to[1] - stop[1]) > 0.004) continue;
      const dx = (to[0] - from[0]) * this.lngMetres;
      const dy = (to[1] - from[1]) * METRES_PER_DEGREE;
      const square = dx * dx + dy * dy;
      const along = square === 0 ? 0
        : ((stop[0] - from[0]) * this.lngMetres * dx + (stop[1] - from[1]) * METRES_PER_DEGREE * dy) / square;
      const share = Math.max(0, Math.min(1, along));
      const at: LngLat = [from[0] + (to[0] - from[0]) * share, from[1] + (to[1] - from[1]) * share];
      const metres = this.metres(stop, at);
      if (metres + snapCost < best) {
        best = metres + snapCost;
        found = { segment, at, metres };
      }
    }
    if (!found) throw new Error(`No street near ${stop.join(",")}`);
    const node = this.nextId;
    this.nextId -= 1;
    this.points.set(node, found.at);
    const { a, b, weight, doors } = found.segment;
    for (const neighbour of [a, b, ...doors]) this.join(node, neighbour, weight);
    doors.push(node);
    return { node, metres: found.metres };
  }

  /** The biggest connected set of streets, so a stop never lands on an island. */
  mainland(): Set<number> {
    const seen = new Set<number>();
    let largest = new Set<number>();
    for (const start of this.edges.keys()) {
      if (seen.has(start)) continue;
      const group = new Set([start]);
      const queue = [start];
      while (queue.length > 0) {
        for (const { to } of this.edges.get(queue.pop()!)!) {
          if (group.has(to)) continue;
          group.add(to);
          queue.push(to);
        }
      }
      for (const node of group) seen.add(node);
      if (group.size > largest.size) largest = group;
    }
    return largest;
  }

  route(from: number, to: number): LngLat[] {
    const goal = this.points.get(to)!;
    const cost = new Map([[from, 0]]);
    const came = new Map<number, number>();
    const done = new Set<number>();
    const heap: [number, number][] = [[0, from]];
    const push = (item: [number, number]) => {
      let i = heap.push(item) - 1;
      while (i > 0) {
        const parent = (i - 1) >> 1;
        if (heap[parent]![0] <= heap[i]![0]) break;
        [heap[parent], heap[i]] = [heap[i]!, heap[parent]!];
        i = parent;
      }
    };
    const pop = (): number => {
      const top = heap[0]!;
      const last = heap.pop()!;
      if (heap.length > 0) {
        heap[0] = last;
        for (let i = 0; ;) {
          const left = 2 * i + 1;
          let least = i;
          if (left < heap.length && heap[left]![0] < heap[least]![0]) least = left;
          if (left + 1 < heap.length && heap[left + 1]![0] < heap[least]![0]) least = left + 1;
          if (least === i) break;
          [heap[least], heap[i]] = [heap[i]!, heap[least]!];
          i = least;
        }
      }
      return top[1];
    };
    while (heap.length > 0) {
      const node = pop();
      if (node === to) break;
      if (done.has(node)) continue;
      done.add(node);
      for (const edge of this.edges.get(node) ?? []) {
        const next = cost.get(node)! + edge.cost;
        if (next >= (cost.get(edge.to) ?? Number.POSITIVE_INFINITY)) continue;
        cost.set(edge.to, next);
        came.set(edge.to, node);
        push([next + this.metres(this.points.get(edge.to)!, goal), edge.to]);
      }
    }
    if (from !== to && !came.has(to)) throw new Error("No walk between two stops");
    const nodes = [to];
    while (nodes[0] !== from) nodes.unshift(came.get(nodes[0]!)!);
    return nodes.map((node) => this.points.get(node)!);
  }
}

async function main() {
  const legs: Record<string, LngLat[]> = {};
  for (const crawl of await publishedCrawlStops()) {
    const pairs = stopPairs(crawl.stops).filter(({ from, to }) => !legs[legCacheKey(from, to)]);
    if (pairs.length === 0) continue;
    const graph = new StreetGraph(await readWays(crawl.id, crawl.stops));
    const mainland = graph.mainland();
    const doors = crawl.stops.map((stop) => graph.snap(stop, mainland));
    for (const { from, to, fromIndex, toIndex } of pairs) {
      const walk = tidyWalkPath(graph.route(doors[fromIndex]!.node, doors[toIndex]!.node));
      legs[legCacheKey(from, to)] = walk.length > 1 ? walk : [walk[0]!, walk[0]!];
    }
    const furthest = Math.max(...doors.map(({ metres }) => metres));
    console.log(`${crawl.id}: ${pairs.length} legs, furthest stop is ${Math.round(furthest)} m from its street`);
  }
  const rows = Object.keys(legs).sort().map((key) => `    ${JSON.stringify(key)}: ${JSON.stringify(legs[key])}`);
  await writeJsonAtomic(OUT, `{\n  "source": "https://www.openstreetmap.org/copyright",\n  "credit": "OpenStreetMap contributors (ODbL)",\n  "observedOn": "${new Date().toISOString().slice(0, 10)}",\n  "legs": {\n${rows.join(",\n")}\n  }\n}\n`);
  console.log(`${rows.length} legs written to ${OUT}`);
}

void main();
