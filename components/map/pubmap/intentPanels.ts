"use client";

import dynamic from "next/dynamic";

// Map panels that open only on a reader's intent: the planner, the phone's
// layers tabs, a selected pub's peek price, a landmark story and the log
// fallback. None of them draws a first pin, so they load after the pins show
// (warmIntentPanels) or on first use, never in the map's first chunk group.

const plannerPanel = () => import("@/components/map/pubmap/MapPlannerPanel");
const tabs = () => import("@/components/ui/tabs");
const peekPintPrice = () => import("@/components/map/VenuePeekPintPrice");
const landmarkStory = () => import("@/components/map/LandmarkStoryBody");
const logIntentFallback = () => import("@/components/map/pubmap/LogIntentFallback");

export const MapPlannerPanel = dynamic(plannerPanel, { ssr: false });
export const Tabs = dynamic(() => tabs().then((m) => m.Tabs), { ssr: false });
export const TabsList = dynamic(() => tabs().then((m) => m.TabsList), { ssr: false });
export const TabsTrigger = dynamic(() => tabs().then((m) => m.TabsTrigger), { ssr: false });
export const TabsContent = dynamic(() => tabs().then((m) => m.TabsContent), { ssr: false });
export const VenuePeekPintPrice = dynamic(peekPintPrice, { ssr: false });
export const LandmarkStoryBody = dynamic(landmarkStory, { ssr: false });
export const LandmarkStoryHead = dynamic(() => landmarkStory().then((m) => m.LandmarkStoryHead), { ssr: false });
export const LogIntentFallback = dynamic(() => logIntentFallback().then((m) => m.LogIntentFallback), { ssr: false });

/** Fetch every intent panel so a first tap does not wait on the network. */
export function warmIntentPanels(): void {
  for (const load of [plannerPanel, tabs, peekPintPrice, landmarkStory, logIntentFallback]) {
    void load().catch(() => {});
  }
}
