import type { CuratedWalk } from "@/lib/curatedWalk";
import { distanceToPathMetres } from "@/lib/walkRoute";

/** A pub is on the walk if it is within about two minutes of the route. */
export const WALK_PUB_REACH_METRES = 150;

export function curatedWalkReach(walk: CuratedWalk) {
  let west = Infinity;
  let east = -Infinity;
  let south = Infinity;
  let north = -Infinity;
  for (const [lng, lat] of walk.path) {
    west = Math.min(west, lng);
    east = Math.max(east, lng);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  }
  const latPad = WALK_PUB_REACH_METRES / 111_320;
  const lngPad = latPad / Math.cos(((south + north) / 2) * Math.PI / 180);
  return (point: [number, number]): boolean => {
    const [lng, lat] = point;
    return walk.stops.length > 0
      && lng >= west - lngPad && lng <= east + lngPad
      && lat >= south - latPad && lat <= north + latPad
      && distanceToPathMetres(point, walk.path) <= WALK_PUB_REACH_METRES;
  };
}
