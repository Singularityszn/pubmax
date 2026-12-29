"use client";

import { createElement, useEffect, useState, type ComponentProps } from "react";

import { lazyPanel } from "@/components/map/lazyPanel";
import { loadVenueControls, loadVenueOverview, loadVenueSheet } from "@/components/map/loadVenueSheet";
import { mapPanelWarmup, opensOnPhoneMap } from "@/lib/mapWarmup";
import { readOfferVenueIds } from "@/lib/offerVenueIds";
import { warmVenueDetail } from "@/lib/warmVenueDetail";
import { afterPinsVisible } from "@/lib/performanceMarks";
import { PRICE_PENDING_LINE } from "@/lib/venuePriceLane";
import type { LandmarkStoryHead as StoryHead } from "@/components/map/LandmarkStoryBody";
import type { LogIntentFallback as LogFallback } from "@/components/map/pubmap/LogIntentFallback";

// Map panels that open only on a reader's intent: the planner, a selected pub's
// peek price, a landmark story and the log fallback. None of them draws a first pin, so they load after the
// pins show (warmIntentPanels) or on first use, never in the map's first chunk
// group. A failed load stays inside its panel and offers a retry.

const plannerPanel = () => import("@/components/map/pubmap/MapPlannerPanel");
const peekPintPrice = () => import("@/components/map/VenuePeekPintPrice");
const landmarkStory = () => import("@/components/map/LandmarkStoryBody");
const logIntentFallback = () => import("@/components/map/pubmap/LogIntentFallback");

const panelWait = createElement("div", { className: "lazyPanelWait", role: "status", "aria-label": "Loading" });

export const MapPlannerPanel = lazyPanel(plannerPanel, "The planner could not open.", panelWait);
export const VenuePeekPintPrice = lazyPanel(
  peekPintPrice,
  "The price could not load.",
  createElement("span", { role: "status" }, PRICE_PENDING_LINE),
);
export const LandmarkStoryBody = lazyPanel(landmarkStory, "The story could not open.", panelWait);
export const LandmarkStoryHead = lazyPanel<ComponentProps<typeof StoryHead>>(
  () => landmarkStory().then((m) => ({ default: m.LandmarkStoryHead })),
  "The story could not open.",
);
export const LogIntentFallback = lazyPanel<ComponentProps<typeof LogFallback>>(
  () => logIntentFallback().then((m) => ({ default: m.LogIntentFallback })),
  "This could not open.",
  panelWait,
);

let logIntentFallbackSettled = false;
const preloadLogIntentFallback = () => LogIntentFallback.preload().finally(() => {
  logIntentFallbackSettled = true;
});

export function warmVenueOnIntent(id: string): void {
  if (document.hidden) return;
  const mode = mapPanelWarmup(navigator);
  if (mode === "off") return;
  if (mode === "parallel" && opensOnPhoneMap()) void readOfferVenueIds();
  void warmVenueDetail(id);
  void loadVenueSheet().catch(() => {});
}

/** An explicit tap always imports its panel directly, even during a slow warmup. */
export function warmIntentPanels(): () => void {
  let cancelled = false;
  const mode = () => cancelled || document.hidden ? "off" : mapPanelWarmup(navigator);
  const warm = async () => {
    if (mode() === "off") return;
    if (mode() === "parallel") {
      await Promise.allSettled([plannerPanel(), peekPintPrice(), landmarkStory(), preloadLogIntentFallback()]);
      if (mode() === "parallel" && opensOnPhoneMap()) {
        void import("../inspector/venueSheetStyles").catch(() => {});
      }
      return;
    }
    const detail = opensOnPhoneMap() ? [] : [loadVenueControls, loadVenueOverview];
    for (const load of [peekPintPrice, ...detail, plannerPanel, preloadLogIntentFallback, landmarkStory]) {
      if (mode() === "off") return;
      await load().catch(() => {});
    }
  };
  const cancel = afterPinsVisible(() => { void warm(); });
  return () => { cancelled = true; cancel(); };
}

/**
 * The phone sheet for a log request opens once the pub picker's code has
 * arrived, so it opens at the picker's height. A blank wait shorter than the
 * picker grew the sheet under the reader when the code landed. A failed load
 * still opens the sheet, and the picker then offers its own retry.
 */
export function useLogIntentFallbackReady(wanted: boolean): boolean {
  const [settled, setSettled] = useState(logIntentFallbackSettled);
  useEffect(() => {
    if (!wanted || settled) return;
    let live = true;
    const settle = () => {
      if (live) setSettled(true);
    };
    preloadLogIntentFallback().then(settle, settle);
    return () => {
      live = false;
    };
  }, [settled, wanted]);
  return wanted && settled;
}
