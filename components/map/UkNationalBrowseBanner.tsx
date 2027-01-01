"use client";

import { MapPin, X } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { WHOLE_MAP_NAME } from "@/lib/mapDisplayName";
import { hiddenOverviewCopy, nationalBrowseCopy } from "@/lib/nationalBrowseCopy";

import "./ukPlaceArrivalBanner.css";

type UkNationalBrowseBannerProps = {
  /** What the settled view is called. */
  placeName?: string;
  /** The kinds the reader switched off, while they empty the zoomed-out map. */
  hidden?: { kinds: readonly string[]; onShow: () => void };
};

/** Note for the zoomed-out map off a city: no priced promises. */
export default function UkNationalBrowseBanner({
  hidden,
  placeName = WHOLE_MAP_NAME,
}: UkNationalBrowseBannerProps) {
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) return null;

  const hiddenCopy = hidden ? hiddenOverviewCopy(hidden.kinds) : null;
  const copy = hiddenCopy ?? nationalBrowseCopy(placeName);
  const label = hiddenCopy ? "Hidden types of place" : `${placeName} pub map`;

  const words = (
    <span className="ukPlaceArrivalCopy">
      <strong>{copy.title}</strong>
      {copy.body ? <span>{copy.body}</span> : null}
    </span>
  );

  return (
    <aside className="ukPlaceArrival" data-variant={hidden ? "hidden" : "national"} aria-label={label} role={hidden ? "status" : undefined}>
      <MapPin className="ukPlaceArrivalIcon" size={16} aria-hidden="true" />
      {hidden && hiddenCopy ? (
        <span className="ukPlaceArrivalAsk">
          {words}
          <Button type="button" variant="secondary" onClick={hidden.onShow}>{hiddenCopy.action}</Button>
        </span>
      ) : words}
      <button
        type="button"
        className="ukPlaceArrivalDismiss"
        onClick={() => setDismissed(true)}
        aria-label={`Dismiss ${label} note`}
      >
        <X size={20} aria-hidden="true" />
      </button>
    </aside>
  );
}
