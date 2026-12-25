import { afterBootEngine } from "@/components/map/bootEngineHold";

let arrived = false;

// Only map routes share these imports. The tab bar enters through lib/mapWarmup.
export function loadMapCanvas() {
  return afterBootEngine()
    .then(() => import("@/components/map/mapCanvasEntry"))
    .then((code) => {
      arrived = true;
      return code;
    });
}

/** Whether the canvas code, and the map engine it waits for, has arrived in this document. */
export function mapCanvasCodeArrived(): boolean {
  return arrived;
}
