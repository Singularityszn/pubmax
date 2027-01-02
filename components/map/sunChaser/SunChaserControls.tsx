"use client";

// The Sun Chaser chip (it reads "In the sun", the captain's label), inside the map's pub feature controls on both widths.
// It holds no sun maths: the slider, the status line and the map layer load
// only once the chip is on (SunChaserPanel.tsx, components/PubMap.tsx).

import { lazyPanel } from "@/components/map/lazyPanel";
import { setSunChaserEnabled, useSunChaserEnabled } from "./sunChaserStore";

const SunChaserPanel = lazyPanel(() => import("./SunChaserPanel"), "Couldn't load the sun.");

export default function SunChaserControls() {
  const enabled = useSunChaserEnabled();
  return (
    <div className="sunChaserControls">
      <button
        type="button"
        className="sunChaserChip"
        aria-pressed={enabled}
        onClick={() => setSunChaserEnabled(!enabled)}
      >
        <span aria-hidden="true" className="sunChaserChipDot" />
        In the sun
      </button>
      {enabled ? <SunChaserPanel /> : null}
    </div>
  );
}
