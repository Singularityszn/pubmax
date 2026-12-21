"use client";

import { MapPin, X } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  hiddenOverviewCopy,
  UK_NATIONAL_BROWSE_COPY,
  UK_OUTSIDE_CITY_COPY,
} from "@/lib/ukNationalBrowse";

import "./ukPlaceArrivalBanner.css";

type UkNationalBrowseBannerProps = {
  /** `national` is `/map?uk=1`; `outside` is camera past the active city box. */
  variant?: "national" | "outside";
  /** The kinds the reader switched off, while they empty the zoomed-out map. */
  hidden?: { kinds: readonly string[]; onShow: () => void };
};

/** Coverage note for national browse or pan-outside-city — no priced promises. */
export default function UkNationalBrowseBanner({
  variant = "national",
  hidden,
}: UkNationalBrowseBannerProps) {
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) return null;

  const hiddenCopy = hidden ? hiddenOverviewCopy(hidden.kinds) : null;
  const copy = hiddenCopy ??
    (variant === "outside" ? UK_OUTSIDE_CITY_COPY : UK_NATIONAL_BROWSE_COPY);
  const label = hiddenCopy ? "Hidden venue types" : variant === "outside" ? "Outside priced city map" : "UK pub map";

  const words = (
    <span className="ukPlaceArrivalCopy">
      <strong>{copy.title}</strong>
      {copy.body ? <span>{copy.body}</span> : null}
    </span>
  );

  return (
    <aside className="ukPlaceArrival" data-variant={hidden ? "hidden" : variant} aria-label={label} role={hidden ? "status" : undefined}>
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
