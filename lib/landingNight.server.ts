import "server-only";

import { storedWalkLeg } from "@/lib/curatedWalkLegs.server";
import { LANDING_NIGHT_PUB_IDS, type LandingNight, type LandingNightPub } from "@/lib/landingNight";
import type { SlimVenue } from "@/lib/venuesSlim";
import { walkMinutesFromKm } from "@/lib/walkMinutes";
import { polylineDistanceKm, type LngLat } from "@/lib/walkRoute";

// The camera both pictures in public/landing/night were taken with: looking
// straight down, 760 CSS pixels square. New pictures need new numbers here.
const CAMERA = { lng: -0.0566, lat: 51.5043, zoom: 14, width: 760, height: 760 };

function mercator([lng, lat]: LngLat): [number, number] {
  const sin = Math.sin((lat * Math.PI) / 180);
  const world = 512 * 2 ** CAMERA.zoom;
  return [(lng / 360 + 0.5) * world, (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * world];
}

/** Where a place falls on the picture, in percent of its width and height. */
function onPicture(place: LngLat): { x: number; y: number } {
  const [x, y] = mercator(place);
  const [cx, cy] = mercator([CAMERA.lng, CAMERA.lat]);
  return {
    x: Math.round((50 + ((x - cx) / CAMERA.width) * 100) * 10) / 10,
    y: Math.round((50 + ((y - cy) / CAMERA.height) * 100) * 10) / 10,
  };
}

/** The night the homepage draws, or null when a pub has closed or a street path is missing. */
export function landingNight(venues: readonly SlimVenue[]): LandingNight | null {
  const byId = new Map(venues.map((venue) => [venue.id, venue]));
  const stops = LANDING_NIGHT_PUB_IDS.flatMap((id) => byId.get(id) ?? []).filter(({ retired }) => !retired);
  if (stops.length !== LANDING_NIGHT_PUB_IDS.length) return null;
  const pubs: LandingNightPub[] = stops.map((venue) => ({
    id: venue.id,
    name: venue.name,
    ...onPicture([venue.lng, venue.lat]),
  }));
  const walks = stops.slice(1).flatMap((to, index) => {
    const from = stops[index]!;
    const path = storedWalkLeg([from.lng, from.lat], [to.lng, to.lat]);
    if (!path?.length) return [];
    return [{
      minutes: walkMinutesFromKm(polylineDistanceKm(path)),
      points: path.map((place) => { const { x, y } = onPicture(place); return `${x},${y}`; }).join(" "),
    }];
  });
  return walks.length === stops.length - 1 ? { pubs, walks } : null;
}
