import { usePlanNightPresentation, useSealedStops } from "@/components/plan/PlanNightPresentation";
import type { PlanStopDTO } from "@/lib/plan";

/** A late guest can see the check-in while the next stop's envelope is still loading. */
export function useNightStops(visited: readonly number[]) {
  const settings = usePlanNightPresentation();
  const sealed = useSealedStops(visited);
  const pending = Boolean(settings && !settings.value && (settings.loading || settings.message));
  return (stop: Pick<PlanStopDTO, "position" | "venueId">) => {
    if (stop.position === 0 || visited.includes(stop.position)) return "open";
    if (pending) return "waiting";
    return sealed(stop) ? "sealed" : "open";
  };
}
