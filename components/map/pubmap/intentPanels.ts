"use client";

import { createElement, type ComponentProps } from "react";

import { lazyPanel } from "@/components/map/lazyPanel";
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

/** Fetch every intent panel so a first tap does not wait on the network. */
export function warmIntentPanels(): void {
  for (const load of [plannerPanel, peekPintPrice, landmarkStory, logIntentFallback]) {
    void load().catch(() => {});
  }
}
