import type { CSSProperties } from "react";

type RouteThumbnailProps = {
  /** Ordered stop coordinates in [lng, lat] (GeoJSON) order. */
  points: readonly [number, number][];
  className?: string;
  label?: string;
  /**
   * Stop numbers to print on the pins, one per point. When given, the pins grow
   * to hold the number so the shape reads against a numbered list beside it
   * (the invite page). Left out, the thumbnail stays the small unlabelled shape
   * the /crawls cards use.
   */
  stopNumbers?: readonly number[];
  linePoints?: readonly [number, number][];
  numberSize?: "default" | "compact";
  walk?: boolean;
};

const VIEW = 100;
const PAD = 14;

// Invert --ease-out-strong so each stop appears when the line reaches it.
function walkStopDelay(progress: number): number {
  if (progress <= 0) return 0;
  if (progress >= 1) return 800;
  let low = 0;
  let high = 1;
  for (let step = 0; step < 16; step += 1) {
    const t = (low + high) / 2;
    const y = 3 * (1 - t) * (1 - t) * t + 3 * (1 - t) * t * t + t * t * t;
    if (y < progress) low = t; else high = t;
  }
  const t = (low + high) / 2;
  const time = 3 * (1 - t) * (1 - t) * t * 0.23 + 3 * (1 - t) * t * t * 0.32 + t * t * t;
  return Math.round(time * 800);
}

export default function RouteThumbnail({
  points,
  className,
  label,
  stopNumbers,
  linePoints,
  numberSize = "default",
  walk = false,
}: RouteThumbnailProps) {
  if (points.length < 2) return null;

  // Equirectangular normalisation: scale longitude by cos(mid-latitude) so a
  // route's proportions survive the degrees→pixels squash at London latitudes,
  // then fit the larger span into the padded square (uniform scale, centred on
  // the shorter axis) with Y flipped (north up).
  const extentPoints = linePoints?.length ? [...points, ...linePoints] : points;
  const midLat = extentPoints.reduce((sum, p) => sum + p[1], 0) / extentPoints.length;
  const lngScale = Math.cos((midLat * Math.PI) / 180);
  const xsRaw = extentPoints.map((p) => p[0] * lngScale);
  const ysRaw = extentPoints.map((p) => p[1]);
  const minX = Math.min(...xsRaw);
  const maxX = Math.max(...xsRaw);
  const minY = Math.min(...ysRaw);
  const maxY = Math.max(...ysRaw);
  const span = Math.max(maxX - minX, maxY - minY) || 1e-6;
  const inner = VIEW - PAD * 2;
  const xOffset = (span - (maxX - minX)) / 2;
  const yOffset = (span - (maxY - minY)) / 2;
  const coords = points.map((p): [number, number] => [
    PAD + ((p[0] * lngScale - minX + xOffset) / span) * inner,
    PAD + ((maxY - p[1] + yOffset) / span) * inner,
  ]);
  // Numbered pins are 14 units across. Two stops closer than that would paint one
  // pin over the other's number, so the two pins step apart until their numbers
  // can both be read, and every pin stays whole inside the frame. The line still
  // joins the true points.
  const pinCoords: [number, number][] = coords.map(([x, y]) => [x, y]);
  if (stopNumbers) {
    const PIN_R = numberSize === "compact" ? 4.5 : 7;
    const MIN_GAP = PIN_R * 2 + 1;
    const inFrame = (v: number) => Math.min(VIEW - PIN_R, Math.max(PIN_R, v));
    for (let pass = 0; pass < 12; pass += 1) {
      let moved = false;
      for (let i = 1; i < pinCoords.length; i += 1) {
        for (let j = 0; j < i; j += 1) {
          const [xi, yi] = pinCoords[i]!;
          const [xj, yj] = pinCoords[j]!;
          const dist = Math.hypot(xi - xj, yi - yj);
          if (dist >= MIN_GAP - 0.01) continue;
          const ux = dist > 0.01 ? (xi - xj) / dist : Math.SQRT1_2;
          const uy = dist > 0.01 ? (yi - yj) / dist : Math.SQRT1_2;
          const push = (MIN_GAP - dist) / 2;
          pinCoords[i] = [inFrame(xi + ux * push), inFrame(yi + uy * push)];
          pinCoords[j] = [inFrame(xj - ux * push), inFrame(yj - uy * push)];
          moved = true;
        }
      }
      if (!moved) break;
    }
  }
  const lineCoords = linePoints?.map(([lng, lat]) => [
    PAD + ((lng * lngScale - minX + xOffset) / span) * inner,
    PAD + ((maxY - lat + yOffset) / span) * inner,
  ]) ?? coords;
  const polylinePoints = lineCoords.map(([x, y]) => `${x!.toFixed(1)},${y!.toFixed(1)}`).join(" ");

  const distances = coords.map((point, i) => i === 0 ? 0 : Math.hypot(point[0] - coords[i - 1]![0], point[1] - coords[i - 1]![1]));
  const totalDistance = distances.reduce((sum, distance) => sum + distance, 0);
  const cumulativeDistances = distances.map((_, i) => distances.slice(0, i + 1).reduce((sum, distance) => sum + distance, 0));

  const previewYs = [...lineCoords, ...pinCoords].map((point) => point[1]!);
  const previewTop = linePoints?.length ? Math.max(0, Math.min(...previewYs) - 10) : 0;
  const previewBottom = linePoints?.length ? Math.min(VIEW, Math.max(...previewYs) + 10) : VIEW;

  return (
    <svg
      viewBox={`0 ${previewTop} ${VIEW} ${previewBottom - previewTop}`}
      className={className}
      role="img"
      aria-label={label ?? `Route shape: straight lines between ${points.length} stops`}
      preserveAspectRatio="xMidYMid meet"
    >
      <polyline
        points={polylinePoints}
        pathLength={walk ? 1 : undefined}
        data-walk={walk ? "line" : undefined}
        fill="none"
        stroke="currentColor"
        strokeWidth={numberSize === "compact" ? 1.5 : 2.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity={0.55}
      />
      {coords.map(([trueX, trueY], i) => {
        const [x, y] = stopNumbers ? pinCoords[i]! : [trueX, trueY];
        const stopNumber = stopNumbers?.[i];
        const progress = totalDistance ? cumulativeDistances[i]! / totalDistance : i / (coords.length - 1);
        const walkProps = walk ? { "data-walk": "stop", style: { "--walk-delay": `${walkStopDelay(progress)}ms`, transformBox: "fill-box", transformOrigin: "center" } as CSSProperties } : {};
        if (stopNumber === undefined) {
          return (
            <circle
              // Coordinate pairs can repeat (out-and-back routes); index keys a static list.
              key={`${x}-${y}-${i}`}
              {...walkProps}
              cx={x}
              cy={y}
              r={i === 0 || i === coords.length - 1 ? 4 : 2.6}
              fill="currentColor"
            />
          );
        }
        return (
          <g key={`${x}-${y}-${i}`} aria-hidden="true" {...walkProps}>
            <circle cx={x} cy={y} r={numberSize === "compact" ? 4.5 : 7} fill="currentColor" />
            <text
              x={x}
              y={y}
              textAnchor="middle"
              dominantBaseline="central"
              fontSize={numberSize === "compact" ? 5.5 : 8}
              fontWeight={700}
              className="routeThumbnailNumber"
            >
              {stopNumber}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
