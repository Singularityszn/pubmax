// The route draws itself once when a new route arrives: the line grows from
// the first stop to the last. MapLibre has no stroke-dashoffset, so the draw is
// the same LineString cut at a fraction of its own length, and the last frame
// is the whole line, which is what a reduced-motion reader gets straight away.

import { haversineKm } from "@/lib/haversine";

export const ROUTE_DRAW_MS = 600;

/** Ease-in-out: the line gathers pace, then settles on the last stop. */
export function easeInOutCubic(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return x < 0.5 ? 4 * x * x * x : 1 - ((-2 * x + 2) ** 3) / 2;
}

type Position = [number, number];

function linesOf(collection: GeoJSON.FeatureCollection): GeoJSON.Feature<GeoJSON.LineString>[] {
  return collection.features.filter((feature): feature is GeoJSON.Feature<GeoJSON.LineString> =>
    feature.geometry.type === "LineString" && feature.geometry.coordinates.length >= 2);
}

function cumulativeKm(coordinates: Position[]): number[] {
  const lengths: number[] = [0];
  for (let index = 1; index < coordinates.length; index += 1) {
    lengths.push(lengths[index - 1]! + haversineKm(coordinates[index - 1]!, coordinates[index]!));
  }
  return lengths;
}

function cutLine(coordinates: Position[], lengths: number[], target: number): Position[] {
  const kept: Position[] = [coordinates[0]!];
  for (let index = 1; index < coordinates.length; index += 1) {
    const end = lengths[index]!;
    const here = coordinates[index]!;
    if (end <= target) {
      kept.push(here);
      continue;
    }
    const start = lengths[index - 1]!;
    const previous = coordinates[index - 1]!;
    const share = end === start ? 0 : (target - start) / (end - start);
    kept.push([
      previous[0] + (here[0] - previous[0]) * share,
      previous[1] + (here[1] - previous[1]) * share,
    ]);
    break;
  }
  return kept;
}

/** The first `progress` of the route, by length, across its segments in travel order. 1 returns the collection untouched. */
export function partialRouteLine(
  collection: GeoJSON.FeatureCollection,
  progress: number,
): GeoJSON.FeatureCollection {
  const lines = linesOf(collection);
  if (lines.length === 0 || progress >= 1) return collection;
  if (progress <= 0) return { type: "FeatureCollection", features: [] };

  const lengths = lines.map((line) => cumulativeKm(line.geometry.coordinates as Position[]));
  const total = lengths.reduce((sum, line) => sum + line[line.length - 1]!, 0);
  if (total <= 0) return collection;
  let remaining = total * progress;

  const features: GeoJSON.Feature<GeoJSON.LineString>[] = [];
  for (const [index, line] of lines.entries()) {
    const lineLengths = lengths[index]!;
    const length = lineLengths[lineLengths.length - 1]!;
    if (length <= remaining) {
      features.push(line);
      remaining -= length;
      continue;
    }
    const coordinates = cutLine(line.geometry.coordinates as Position[], lineLengths, remaining);
    features.push({ ...line, geometry: { type: "LineString", coordinates } });
    break;
  }
  return { type: "FeatureCollection", features };
}
