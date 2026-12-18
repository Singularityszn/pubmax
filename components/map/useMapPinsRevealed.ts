"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

import {
  hasEarlyMapRevealed,
  subscribeEarlyMapRevealed,
} from "@/lib/earlyMapState";
import { MAP_PIN_REVEAL_EVENT } from "@/lib/mapPinRevealEvent";

/**
 * Latches the canvas's painted-pin announcement, which is what lifts the held
 * loading frame. The latch is RESETTABLE on purpose: a canvas re-init (retry,
 * context loss) tears the map down and paints again, so a one-shot latch would
 * leave that load with no loading chrome at all. A city change needs no reset:
 * PubMaxingShell mounts PubMap with key={cityId}, so the latch starts false.
 */
export function useMapPinsRevealed(): {
  pinsRevealed: boolean;
  earlyRevealed: boolean;
  resetPinReveal: () => void;
} {
  const earlyStoreRevealed = useSyncExternalStore(
    subscribeEarlyMapRevealed,
    hasEarlyMapRevealed,
    () => false,
  );
  const [resetEarly, setResetEarly] = useState(false);
  const [pinsRevealedState, setPinsRevealedState] = useState(false);

  const earlyRevealed = earlyStoreRevealed && !resetEarly;
  const pinsRevealed = pinsRevealedState || earlyRevealed;

  useEffect(() => {
    const onReveal = () => setPinsRevealedState(true);
    window.addEventListener(MAP_PIN_REVEAL_EVENT, onReveal);
    return () => window.removeEventListener(MAP_PIN_REVEAL_EVENT, onReveal);
  }, []);

  const resetPinReveal = useCallback(() => {
    setPinsRevealedState(false);
    setResetEarly(true);
  }, []);

  return { pinsRevealed, earlyRevealed, resetPinReveal };
}
