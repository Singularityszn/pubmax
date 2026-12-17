import { isBoroughBrowseArrival } from "@/lib/mapArrival";
import { mapRequestNeedsDocumentTwin } from "@/lib/mapDocumentTwin";

export type BoroughBounds = readonly [name: string, west: number, south: number, east: number, north: number];

export function boroughBoundsForQuery(search: string, bounds: readonly BoroughBounds[]) {
  if (!bounds.length || !isBoroughBrowseArrival(search)) return null;
  const params = new URLSearchParams(search);
  if (mapRequestNeedsDocumentTwin(params) || params.get("mode") === "build") return null;
  if (["sel", "lat", "lng", "at", "area", "to", "landmark"].some(key => params.get(key)?.trim())) return null;
  const query = params.get("q")?.trim().toLowerCase();
  return bounds.find(([name]) => name.toLowerCase() === query) ?? null;
}
