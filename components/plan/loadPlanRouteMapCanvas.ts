/** One loader, so the page that warms the route map downloads the files the map itself opens with. */
export function loadPlanRouteMapCanvas() {
  return import("@/components/map/canvas/PlanCrawlRouteMapCanvas");
}
