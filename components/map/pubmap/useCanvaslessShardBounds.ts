"use client";

import { useEffect, useRef, useState, type RefObject } from "react";

import { boundsForOpeningView } from "@/lib/mapOpeningBounds";
import { openingLoadViewportFor, type MapBounds } from "@/lib/slimShards";
import { MAP_LOADING_SLOW_AFTER_MS } from "@/lib/mapLoadingCopy";

type Viewport = { center: [number, number]; zoom: number };

// Supply bounds when the canvas cannot report them, including after an area change.
export function useCanvaslessShardBounds(
  door: RefObject<((bounds: MapBounds) => void) | null>,
  {
    canvasUnavailable,
    canvasErrored,
    canvasAttempt,
    waiting,
    scopeKey,
    viewport,
    cityView,
  }: {
    canvasUnavailable: boolean;
    canvasErrored: boolean;
    canvasAttempt: number;
    waiting: boolean;
    scopeKey: string;
    viewport: Viewport;
    cityView: Viewport;
  },
): boolean {
  const [elapsedKey, setElapsedKey] = useState<string | null>(null);
  const handedRef = useRef<string | null>(null);
  const key = `${scopeKey}:${canvasAttempt}`;
  useEffect(() => {
    if (!waiting) {
      const timer = window.setTimeout(() => setElapsedKey(null), 0);
      return () => window.clearTimeout(timer);
    }
    const timer = window.setTimeout(() => setElapsedKey(key), MAP_LOADING_SLOW_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [key, waiting]);
  const slow = waiting && elapsedKey === key;
  const [lng, lat] = viewport.center;
  useEffect(() => {
    if (!canvasUnavailable && !canvasErrored && !slow) {
      handedRef.current = null;
      return;
    }
    const handoffKey = `${key}:${lng}:${lat}:${viewport.zoom}`;
    const bounds = boundsForOpeningView(openingLoadViewportFor({ center: [lng, lat], zoom: viewport.zoom }, cityView));
    let active = true;
    queueMicrotask(() => {
      if (!active || handedRef.current === handoffKey) return;
      handedRef.current = handoffKey;
      door.current?.(bounds);
    });
    return () => { active = false; };
  }, [canvasErrored, canvasUnavailable, cityView, door, key, lat, lng, slow, viewport.zoom]);
  return slow;
}
