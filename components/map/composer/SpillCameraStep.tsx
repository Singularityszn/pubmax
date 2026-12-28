import { ICON_SIZE } from "@/lib/iconScale";
import { Camera, SmilePlus, X } from "lucide-react";

import type { PintDropsState } from "@/components/map/usePintDrops";

type SpillCameraStepProps = {
  pintPhoto: PintDropsState["pintPhoto"];
  pintInputRef: PintDropsState["pintInputRef"];
  venueInputRef: PintDropsState["venueInputRef"];
  pickPhoto: PintDropsState["pickPhoto"];
  removePhoto: PintDropsState["removePhoto"];
};

// ── Compact photo action (mobile) ─────────────────────────────────────
//   On a phone the shot is immediately available, but the rest of the
//   composer stays visible so a price/story drop is not blocked by camera
//   setup. Desktop renders the classic inline photo pair lower down.
export function SpillCameraStep({
  pintPhoto,
  pintInputRef,
  venueInputRef,
  pickPhoto,
  removePhoto,
}: SpillCameraStepProps) {
  return (
    <div className="spillCameraStep" data-testid="spill-camera-step">
      <div className="spillCameraHeader">
        <span className="spillStepEyebrow">Start with the shot</span>
        <span className="spillCameraHint">9:16 Spill preview</span>
      </div>
      {pintPhoto ? (
        <div className="spillCaptureRail hasShot">
          <div className="spillCameraShot">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={pintPhoto.previewUrl}
              alt="Preview of your pint photo"
              decoding="async"
            />
            <span className="spillShotStamp">Shot ready</span>
          </div>
          <button
            type="button"
            className="photoRemove"
            onClick={() => removePhoto("pint")}
            aria-label="Remove pint photo"
          >
            <X size={ICON_SIZE.inline} /> Retake
          </button>
        </div>
      ) : (
        <div className="spillCaptureRail">
          <div className="spillCameraFrame" aria-hidden="true">
            <span className="spillCameraLens">
              <Camera size={30} />
            </span>
            <span className="spillShotStamp">Rear camera first</span>
          </div>
          <div className="spillCameraActions">
          {/* Rear camera first — the pour is the hero. `capture="environment"`
              opens the rear camera on mobile; on desktop it's a file pick. */}
            <label className="spillCameraBtn primary">
              <Camera size={ICON_SIZE.inline} />
              <span>Snap the pour</span>
              <input
                ref={pintInputRef}
                type="file"
                accept="image/*"
                // eslint-disable-next-line no-restricted-syntax -- this is a camera button
                capture="environment"
                aria-label="Snap the pour: take a pint photo"
                onChange={(event) =>
                  pickPhoto("pint", event.target.files?.[0], event.target)
                }
              />
            </label>
          {/* Flip to the front camera for a bar selfie. Stored in the venue
              slot so provenance/photo semantics are unchanged. */}
            <label className="spillCameraBtn">
              <SmilePlus size={16} />
              <span>Flip: you at the bar</span>
              <input
                ref={venueInputRef}
                type="file"
                accept="image/*"
                // eslint-disable-next-line no-restricted-syntax -- this is a front camera button
                capture="user"
                aria-label="Flip. You at the bar: take a selfie"
                onChange={(event) =>
                  pickPhoto("venue", event.target.files?.[0], event.target)
                }
              />
            </label>
          </div>
        </div>
      )}
    </div>
  );
}
