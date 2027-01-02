"use client";

import { useSyncExternalStore } from "react";

import { floatingFailure, lazyPanel } from "@/components/map/lazyPanel";
import { liveShareNoted, subscribeLiveShareNoted } from "@/lib/liveLocationDeparture";

// Stop loads the moment there is a share to stop, while the share itself still has signal.
const LiveShareStops = lazyPanel(
  () => import("@/components/map/liveOverlays/LiveShareStops"),
  (_, retry) => floatingFailure("Couldn't load Stop sharing.")({}, retry),
);

export default function LiveShareStopGate({ currentPlanId }: { currentPlanId?: string }) {
  const noted = useSyncExternalStore(subscribeLiveShareNoted, liveShareNoted, () => false);
  return noted ? <LiveShareStops currentPlanId={currentPlanId} /> : null;
}
