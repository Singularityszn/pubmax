import "server-only";

import { MAP_OPENING_PREVIEW_CAMERA } from "@/lib/mapOpeningPreview";
import mapOpeningSnapshot from "@/lib/mapOpeningSnapshot.json";
import {
  resolveOpeningGround,
  type MapOpeningSnapshotMeta,
  type OpeningGround,
} from "@/lib/mapOpeningSnapshot";

/**
 * The basemap picture to lay under the opening discs (lib/mapOpeningSnapshot.ts),
 * or null when the committed snapshot was drawn for another camera than the one
 * a cold first visit opens on. Read from the committed metadata at build. A
 * leaf of its own, because the root layout names the picture to the theme
 * script and must not load the venue data the discs are read from.
 */
export function loadMapOpeningGround(): OpeningGround | null {
  // JSON widens the centre to number[]; __tests__/mapOpeningSnapshot.test.ts
  // holds the file to the shape.
  return resolveOpeningGround(
    mapOpeningSnapshot as unknown as MapOpeningSnapshotMeta,
    MAP_OPENING_PREVIEW_CAMERA,
  );
}
