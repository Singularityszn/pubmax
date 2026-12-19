import type * as maplibregl from "maplibre-gl";

import { whenBottomSheetSettles } from "./bottomSheetGeometry";
import { easeOutCubic } from "./easing";
import type { useMapCamera } from "./useMapCamera";

const PIN_CARD_SELECTOR = ".explorePinCard";
const PHONE_MAP_QUERY = "(max-width: 640px)";
// The pin's price label hangs below the tapped point.
const PIN_CLEARANCE_PX = 40;
const PIN_CARD_CAMERA_MS = 450;

/**
 * A phone pin tap opens the pub card at the foot of the map. When the card
 * lands on the pin that was tapped, ease the map up just enough to show it.
 */
export function keepTappedPinAboveCard(
  map: maplibregl.Map,
  pin: [number, number],
  cinematic: ReturnType<typeof useMapCamera>["cinematic"],
): void {
  if (typeof window === "undefined" || !window.matchMedia(PHONE_MAP_QUERY).matches) return;
  const containerTop = map.getContainer().getBoundingClientRect().top;
  whenBottomSheetSettles(containerTop, (cardTop) => {
    if (cardTop === null) return;
    const overlap = map.project(pin).y - (cardTop - PIN_CLEARANCE_PX);
    if (overlap <= 0) return;
    const centre = map.project(map.getCenter());
    cinematic(
      { center: map.unproject([centre.x, centre.y + overlap]), duration: PIN_CARD_CAMERA_MS, easing: easeOutCubic },
      "venue",
      "user",
    );
  }, { waitForSheet: true, surfaceSelector: PIN_CARD_SELECTOR });
}
