"use client";

import type { Route } from "next";
import { useRouter } from "next/navigation";
import { useCallback } from "react";
import { useIdleTabWarm } from "@/components/nav/useIdleTabWarm";
import { mapPanelWarmup, warmMapRoute } from "@/lib/mapWarmup";

/**
 * Loads the map a page links to once that page has gone quiet, so the first tap
 * opens a map whose engine is already in the browser. For a page whose main way
 * on is the map. The warm skips Save-Data, 3G and slower, and a hidden tab.
 */
export default function WarmMapWhenIdle({ href }: { href: Route }) {
  const router = useRouter();
  const warm = useCallback(() => {
    if (mapPanelWarmup(window.navigator) === "parallel") warmMapRoute<string>(router, href);
  }, [href, router]);
  useIdleTabWarm(true, warm);
  return null;
}
