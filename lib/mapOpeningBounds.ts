import type { MapBounds } from "@/lib/slimShards";

export function mercatorY(lat: number): number {
  const sin = Math.sin((lat * Math.PI) / 180);
  const y = 0.5 - (0.25 * Math.log((1 + sin) / (1 - sin))) / Math.PI;
  return y < 0 ? 0 : y > 1 ? 1 : y;
}

export function latFromMercator(y: number): number {
  const y2 = ((180 - y * 360) * Math.PI) / 180;
  return (360 * Math.atan(Math.exp(y2))) / Math.PI - 90;
}

export function boundsForOpeningView(viewport: { center: [number, number]; zoom: number }): MapBounds {
  const width = typeof window === "undefined" ? 390 : Math.max(window.innerWidth, 1);
  const height = typeof window === "undefined" ? 844 : Math.max(window.innerHeight, 1);
  const scale = 512 * 2 ** viewport.zoom;
  const longitudeDelta = (width * 180) / scale;
  const [lng, lat] = viewport.center;
  // Keep the pitch allowance in world pixels. A degree of latitude covers
  // more pixels in London than at the equator.
  const halfHeight = (height * 1.4) / (2 * scale);
  const y = mercatorY(lat);
  return {
    west: lng - longitudeDelta,
    south: Math.max(-85, latFromMercator(y + halfHeight)),
    east: lng + longitudeDelta,
    north: Math.min(85, latFromMercator(y - halfHeight)),
  };
}
