import { haversineKm } from "@/lib/haversine";
import { isNightAreaRouteReady, nearestNightAreaForViewport, tryGetNightArea, type NightArea } from "@/lib/nightAreas";
import { rememberedPatchId, type NightPatchId, type RememberedArea } from "@/lib/nightPatches";
import { nightAreaForPlanIntakePatch } from "@/lib/planIntake";
import type { NearMeLocationFailure } from "@/lib/nearMeLocation";

/**
 * ONE TAP TO A ROUTE. Most people who open /plan leave without typing, so the
 * empty page offers one tap that plans tonight: in the crawl-ready area this
 * device last chose, otherwise in the area nearest the reader, asked for only
 * when they tap. The tap submits a plain sentence through the same path as
 * typing, so it can never plan something a typed description could not.
 */

/** How far from an area's centre still reads as "near me". */
const ONE_TAP_NEAR_KM = 3;

const LONDON = "london";

/** The crawl-ready area this device last chose, or null when it chose none or a borough. */
export function rememberedOneTapArea(remembered: RememberedArea | null, now = new Date()): NightArea | null {
  const patchId = rememberedPatchId(remembered);
  if (!patchId) return null;
  // readRememberedArea only ever answers a patch id resolveNightPatch knows.
  const area = tryGetNightArea(nightAreaForPlanIntakePatch(patchId as NightPatchId));
  return area && area.cityId === LONDON && isNightAreaRouteReady(area, now) ? area : null;
}

/** The area nearest the reader, or null when none is near. */
export function locatedOneTapArea(lat: number, lng: number): NightArea | null {
  const area = nearestNightAreaForViewport(LONDON, [lng, lat]);
  return area && haversineKm([lng, lat], [area.centre.lng, area.centre.lat]) <= ONE_TAP_NEAR_KM ? area : null;
}

/** The sentence the tap submits, read back by the same parser as typed text. */
export function oneTapQuery(area: NightArea): string {
  return `${area.name} tonight`;
}

/** The label on the tap: the remembered area by name, otherwise near me. */
export function oneTapLabel(area: NightArea | null): string {
  return area ? `Tonight in ${area.name}` : "Tonight near me";
}

/** What the page says when the tap cannot plan, and how to go on by typing. */
export function oneTapMessage(reason: NearMeLocationFailure | "out-of-range"): string {
  switch (reason) {
    case "out-of-range":
      return "You're more than 3 km from the areas we can plan. Type an area instead.";
    case "denied":
      return "Location access was denied. Type an area instead.";
    case "timeout":
      return "We could not get your location in time. Type an area instead.";
    case "unsupported":
      return "This browser cannot share your location. Type an area instead.";
    default:
      return "We could not find your location. Type an area instead.";
  }
}
