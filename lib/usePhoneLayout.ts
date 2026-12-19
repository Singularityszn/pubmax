"use client";

import { useSyncExternalStore } from "react";
import { MOBILE_MEDIA_QUERY } from "@/lib/breakpoints";

export function isMobileViewport(): boolean {
  return typeof window !== "undefined" && Boolean(window.matchMedia?.(MOBILE_MEDIA_QUERY).matches);
}

function subscribeMobileViewport(onChange: () => void): () => void {
  const query = window.matchMedia?.(MOBILE_MEDIA_QUERY);
  query?.addEventListener("change", onChange);
  return () => query?.removeEventListener("change", onChange);
}

export function usePhoneLayout(): boolean {
  return useSyncExternalStore(subscribeMobileViewport, isMobileViewport, () => false);
}
