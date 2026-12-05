
import type { ThingsToDoOpportunity } from "@/lib/citymcp/client";

/** Humanise a kind slug (`food_drink` → `Food drink`). */
function labelForKind(kind?: string): string | null {
  if (!kind) return null;
  const normalised = kind.replace(/[_-]+/g, " ").trim();
  if (!normalised) return null;
  return normalised.charAt(0).toUpperCase() + normalised.slice(1);
}

function hasFiniteLocation(
  loc: { lat: number; lng: number } | undefined,
): loc is { lat: number; lng: number } {
  return (
    !!loc &&
    typeof loc.lat === "number" &&
    typeof loc.lng === "number" &&
    Number.isFinite(loc.lat) &&
    Number.isFinite(loc.lng)
  );
}

/** Point FeatureCollection for opportunities that already have coordinates. */
export function opportunitiesToGeoJSON(
  ops: ThingsToDoOpportunity[],
): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [];
  for (const op of ops) {
    const loc = op.place?.location;
    if (!hasFiniteLocation(loc)) continue;
    features.push({
      type: "Feature",
      properties: {
        title: op.title,
        kind: op.kind ?? null,
        kindLabel: labelForKind(op.kind),
        price: op.price ?? null,
        placeId: op.place?.id ?? null,
        placeName: op.place?.name ?? null,
        area: op.place?.area ?? op.areas?.[0] ?? null,
        sourceUrl: op.source?.url ?? null,
        sourceLabel: op.source?.label ?? null,
      },
      geometry: {
        type: "Point",
        coordinates: [loc.lng, loc.lat],
      },
    });
  }
  return { type: "FeatureCollection", features };
}
