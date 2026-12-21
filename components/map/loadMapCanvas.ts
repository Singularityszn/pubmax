import { afterBootEngine } from "@/components/map/bootEngineHold";

// Only map routes share these imports. The tab bar enters through lib/mapWarmup.
export function loadMapCanvas() {
  return afterBootEngine().then(() => import("@/components/map/mapCanvasEntry"));
}

export function loadMobileMapShell() {
  return import("@/components/mobile/MobileMapShell");
}
