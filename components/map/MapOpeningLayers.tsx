import MapOpeningEarly from "@/components/map/MapOpeningEarly";
import MapOpeningPreview from "@/components/map/MapOpeningPreview";
import OpeningPanelControls from "./OpeningPanelControls";
import groundSoft from "@/lib/mapOpeningGroundSoft.json";
import type { MapOpeningLayers as Layers } from "@/lib/mapOpeningPreview.server";

/**
 * The London opening prices drawn by the document: the discs, the street
 * picture under them, and the early price buttons on a phone.
 * public/theme-init.js decides before paint whether this visit shows them.
 */
export default function MapOpeningLayers({ layers: { discs, ground, earlyVenues }, nonce }: { layers: Layers; nonce?: string }) {
  return (
    <>
      <MapOpeningPreview discs={discs} ground={ground} groundSoft={groundSoft} />
      {earlyVenues.length > 0 ? (
        <>
          <MapOpeningEarly venues={earlyVenues} />
          <OpeningPanelControls nonce={nonce} />
        </>
      ) : null}
    </>
  );
}
