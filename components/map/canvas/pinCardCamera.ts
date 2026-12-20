import type * as maplibregl from "maplibre-gl";

import { nextCameraRequestToken } from "@/lib/cameraIntent";

import { whenBottomSheetSettles } from "./bottomSheetGeometry";
import { easeOutCubic } from "./easing";
import type { useMapCamera } from "./useMapCamera";

// The card and the Locate row above it, once the card is in it.
const PIN_CARD_SELECTOR = ".exploreMapEdge:has(.explorePinCard)";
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
  // Taken at the tap, after the tap's own handler, so a Near me or cluster tap
  // made while the card settles is newer and wins.
  const requestToken = nextCameraRequestToken();
  const containerTop = map.getContainer().getBoundingClientRect().top;
  whenBottomSheetSettles(containerTop, (cardTop) => {
    if (cardTop === null) return;
    const at = map.project(pin);
    const clearY = cardTop - PIN_CLEARANCE_PX;
    if (at.y <= clearY) return;
    // The offset is from the container's middle: the move drops the phone's
    // opening padding, so a centre read under that padding would miss.
    const { clientWidth, clientHeight } = map.getContainer();
    cinematic(
      { center: pin, offset: [at.x - clientWidth / 2, clearY - clientHeight / 2], duration: PIN_CARD_CAMERA_MS, easing: easeOutCubic },
      "venue",
      "user",
      requestToken,
    );
  }, { waitForSheet: true, surfaceSelector: PIN_CARD_SELECTOR });
}
