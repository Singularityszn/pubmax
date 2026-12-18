import { MAP_OPENING_PREVIEW_CAMERA } from "@/lib/mapOpeningPreview";
import mapOpeningSnapshot from "@/lib/mapOpeningSnapshot.json";
import { resolveOpeningGround, type MapOpeningSnapshotMeta } from "@/lib/mapOpeningSnapshot";

// The root theme script and the map document must request the same picture.
// Keep this lookup independent of the venue and price readers.
export const openingGround = resolveOpeningGround(
  mapOpeningSnapshot as unknown as MapOpeningSnapshotMeta,
  MAP_OPENING_PREVIEW_CAMERA,
);
