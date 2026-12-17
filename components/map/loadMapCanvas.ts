// Only map routes share this import. The tab bar enters through lib/mapWarmup.
export function loadMapCanvas() {
  return import("@/components/map/mapCanvasEntry");
}
