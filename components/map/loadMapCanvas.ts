import { afterBootEngine } from "@/components/map/bootEngineHold";
import { loadRouteCanvas } from "@/lib/mapWarmup";

let arrived = false;

export function loadMapCanvas() {
  return afterBootEngine()
    .then(() => loadRouteCanvas(() => import("@/components/map/mapCanvasEntry")))
    .then((code) => {
      arrived = true;
      return code;
    });
}

/** Whether the canvas code, and the map engine it waits for, has arrived in this document. */
export function mapCanvasCodeArrived(): boolean {
  return arrived;
}
