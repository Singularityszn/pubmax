import type { CSSProperties } from "react";

import { glassPoints, type GlassPoint } from "@/lib/dotGlass";

// Decorative empty glass for missing pages and unclaimed profiles.
// Only the last row is lit. The surrounding text carries the meaning.
const SPACING = 8;
const WIDTH = 72;
const HEIGHT = 112;

function Dots({ points, style }: { points: GlassPoint[]; style: CSSProperties }) {
  return (
    <g style={style}>
      {points.map((p) => (
        <circle key={`${p.x}-${p.y}`} cx={p.x} cy={p.y} r={SPACING * 0.36} />
      ))}
    </g>
  );
}

export function EmptyGlassArt() {
  const points = glassPoints(WIDTH, HEIGHT, SPACING);
  const bottom = points[0]?.y;
  return (
    <svg aria-hidden="true" focusable="false" width={WIDTH} height={HEIGHT} viewBox={`0 0 ${WIDTH} ${HEIGHT}`}>
      <Dots points={points.filter((p) => p.y !== bottom)} style={{ fill: "var(--muted)", fillOpacity: 0.32 }} />
      <Dots
        points={points.filter((p) => p.y === bottom)}
        style={{ fill: "color-mix(in srgb, var(--amber) 80%, var(--ink))" }}
      />
    </svg>
  );
}
