import MapOpeningEarly from "@/components/map/MapOpeningEarly";
import MapOpeningPreview from "@/components/map/MapOpeningPreview";
import OpeningPanelControls from "./OpeningPanelControls";
import groundSoft from "@/lib/mapOpeningGroundSoft.json";
import type { cityMapOpeningLayers } from "@/lib/cityMapOpening";
import type { CityId } from "@/lib/cities";
import { openingCameraFor } from "@/lib/mapOpeningPreview";
import type { MapOpeningLayers as Layers } from "@/lib/mapOpeningPreview.server";

/**
 * A city's opening prices drawn by the document: the discs, the early price
 * buttons and, for London, the street picture under them.
 * public/theme-init.js decides before paint whether this visit shows them.
 * London's documents are named there. Another city's document asks it here,
 * because only a city with recorded prices carries these layers.
 */
export default function MapOpeningLayers({ layers, nonce, cityId = "london" }: {
  layers: Layers | ReturnType<typeof cityMapOpeningLayers>;
  nonce?: string;
  cityId?: CityId;
}) {
  const { discs, ground, earlyVenues } = layers;
  const camera = openingCameraFor(cityId);
  return (
    <>
      {cityId === "london" ? null : (
        <script nonce={nonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: "window.__pubmaxOpenCityPreview?.()" }} />
      )}
      <MapOpeningPreview discs={discs} ground={ground} groundSoft={groundSoft} camera={camera} />
      {earlyVenues.length > 0 ? (
        <>
          <MapOpeningEarly venues={earlyVenues} pitch={camera.pitch} note={"note" in layers ? layers.note : undefined} />
          {cityId === "london" ? <OpeningPanelControls nonce={nonce} /> : null}
        </>
      ) : null}
    </>
  );
}
