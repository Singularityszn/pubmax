import type { StoredRouteDraft } from "@/components/plan/PlanComposer";

export function planRouteHasDetails(route: StoredRouteDraft, replacing: boolean): boolean {
  return Boolean(route.nightContext || (replacing && Object.values(route.explicitNightContext ?? {}).some((value) => value !== undefined))
    || route.routeNight || route.routeRevision !== null || route.groundingProof || route.createOperationKey || route.planAnchor
    || route.stops.some((stop) => stop.alternatives.length > 0));
}
