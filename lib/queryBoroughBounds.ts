import { isBoroughBrowseArrival } from "@/lib/mapArrival";

export type BoroughBounds = readonly [name: string, west: number, south: number, east: number, north: number];

export function boroughBoundsForQuery(search: string, bounds: readonly BoroughBounds[]) {
  if (!bounds.length || !isBoroughBrowseArrival(search)) return null;
  const params = new URLSearchParams(search);
  if (params.get("sel")?.trim() || params.has("lat") || params.has("lng") || params.has("at")) return null;
  const query = params.get("q")?.trim().toLowerCase();
  return bounds.find(([name]) => name.toLowerCase() === query) ?? null;
}
