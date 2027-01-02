"use client";

import "./citySuggestBanner.css";
import { useSyncExternalStore, type MouseEvent } from "react";
import { LocateFixed, X } from "lucide-react";

import { buttonVariants } from "@/components/ui/button";
import { ICON_SIZE } from "@/lib/iconScale";
import {
  getMapLocationControlAvailable,
  getMapLocationControlServerSnapshot,
  getMapLocationPermission,
  settleMapLocationAsk,
  subscribeMapLocationControl,
} from "@/lib/mapLocationPrompt";
import { mapSearchControl } from "@/lib/mapSearchControl";
import { nearMeLocationMessage } from "@/lib/nearMeLocation";

/**
 * Offers location once on each visit, to everybody the browser has not already
 * said yes for. Only the tap opens the browser's own question. Where the browser
 * blocks location, a button that asks would do nothing, so it offers an area.
 */
export default function CitySuggestBanner({
  onUseLocation,
  onChooseArea,
}: {
  onUseLocation: () => void;
  onChooseArea: () => void;
}) {
  const visible = useSyncExternalStore(
    subscribeMapLocationControl,
    getMapLocationControlAvailable,
    getMapLocationControlServerSnapshot,
  );
  const permission = useSyncExternalStore(subscribeMapLocationControl, getMapLocationPermission, () => "reading");
  if (!visible || permission === "reading") return null;

  const blocked = permission === "denied";
  // The strip goes on the press. A key press has no pointer detail, and its focus needs a place to go.
  const settle = (event: MouseEvent) => {
    if (event.detail === 0) mapSearchControl()?.focus({ preventScroll: true });
    settleMapLocationAsk();
  };
  return (
    <aside className="citySuggestBanner" aria-label="Your location">
      <p className="citySuggestBannerCopy">
        {blocked ? nearMeLocationMessage("denied") : "Find the cheapest drinks near you"}
      </p>
      <div className="citySuggestBannerActions">
        <button
          type="button"
          className={buttonVariants({ variant: "secondary" })}
          onClick={(event) => {
            settle(event);
            (blocked ? onChooseArea : onUseLocation)();
          }}
        >
          {blocked ? "Choose an area" : <><LocateFixed size={ICON_SIZE.inline} aria-hidden="true" /> Use my location</>}
        </button>
        <button
          type="button"
          className="citySuggestBannerDismiss"
          aria-label="Not now"
          onClick={settle}
        >
          <X size={ICON_SIZE.control} aria-hidden="true" />
        </button>
      </div>
    </aside>
  );
}
