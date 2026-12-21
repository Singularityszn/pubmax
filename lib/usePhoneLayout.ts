"use client";

import { useSyncExternalStore } from "react";
import { MOBILE_MEDIA_QUERY } from "@/lib/breakpoints";
import { matchesMedia, subscribeMedia } from "@/lib/mediaQuery";

export function isMobileViewport(): boolean {
  return matchesMedia(MOBILE_MEDIA_QUERY);
}

function subscribeMobileViewport(onChange: () => void): () => void {
  return subscribeMedia(MOBILE_MEDIA_QUERY, onChange);
}

export function usePhoneLayout(): boolean {
  return useSyncExternalStore(subscribeMobileViewport, isMobileViewport, () => false);
}
