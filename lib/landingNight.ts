import type { Route } from "next";

/** Three pubs on our Wapping riverside crawl, in walking order. */
export const LANDING_NIGHT_PUB_IDS = ["venue-1ya67fi", "venue-1d8a5xb", "venue-16pnwmm"] as const;
export const LANDING_NIGHT_AREA = "Wapping";
/** The same three stops, open on the map and ready to change. */
export const LANDING_NIGHT_HREF = `/map?mode=build&pubs=${LANDING_NIGHT_PUB_IDS.join(",")}` as Route;

/** `x` and `y` are percent of the picture. */
export type LandingNightPub = { id: string; name: string; x: number; y: number };
type LandingNightWalk = { minutes: number; points: string };
export type LandingNight = { pubs: LandingNightPub[]; walks: LandingNightWalk[] };
