import { VesselGlyph } from "@/components/brand/VesselGlyph";
import { PLAN_COVER_PRESETS } from "@/lib/planCoverPresets";

import "./planCoverArtwork.css";

export default function PlanCoverArtwork() {
  const preset = PLAN_COVER_PRESETS[0];
  return (
    <div className="planCoverArtwork" style={{ backgroundColor: preset.color }} aria-hidden="true">
      <VesselGlyph className="planCoverArtwork__glyph" kind={preset.kind} arch />
    </div>
  );
}
