"use client";

import { useContext, useEffect, useState } from "react";

import { MapPricesReadContext } from "@/components/map/mapPricesReadContext";
import { MapRecoveryPanel, useMapRecovery } from "@/components/map/MapRecovery";
import PintLoader from "@/components/ui/pint-loader";
import {
  MAP_LOADING_SLOW_AFTER_MS,
  MAP_LOADING_SLOW_LINE,
  mapLoadingPrimaryLine,
} from "@/lib/mapLoadingCopy";

// The map's own held frame, mounted only while the map is still loading. It
// owns the slow line so the threshold is testable without the MapLibre canvas
// graph, and it leaves with the load: pin reveal unmounts it.
export default function MapLoadingFrame({
  mapDisplayName,
  progress,
  openingLocationPromptActive = false,
}: {
  mapDisplayName: string;
  progress: number;
  openingLocationPromptActive?: boolean;
}) {
  const [slow, setSlow] = useState(false);
  const pricesRead = useContext(MapPricesReadContext);
  const hasRecovery = useMapRecovery();

  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), MAP_LOADING_SLOW_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, []);

  return (<>
    <div
      className="mapLoading"
      role="status"
      aria-busy="true"
      aria-live="polite"
      // Accessible name stays literal on purpose: the visible line below
      // carries the dry aside, the announced one states the fact.
      aria-label={`Loading the ${mapDisplayName} pub map.`}
    >
      {/* A plain field, the pint glass and its one line. The frame used to
          draw a fake map out of spans (streets, a river, four pins) on a dot
          grid; the map is about to paint here, so the frame does not pretend
          to be it. */}
      <div className="mapLoadingCopy">
        <PintLoader size="sm" />
        <div className="mapLoadingLines">
          <span>
            {openingLocationPromptActive
              ? "Using your location to find nearby pints."
              : mapLoadingPrimaryLine(mapDisplayName)}
          </span>
          {slow ? <span className="mapLoadingSlow">{MAP_LOADING_SLOW_LINE}</span> : null}
          {pricesRead ? <span className="mapLoadingReads">{pricesRead}</span> : null}
        </div>
      </div>
      {/* Decorative: this sits inside a polite live region, and a stepping
          aria-valuenow would announce the same load four more times over the
          container's own label and the slow line. */}
      <div className="mapLoadingProgress" aria-hidden="true" data-progress={progress}>
        <span className="mapLoadingProgressBar" style={{ width: `${progress}%` }} />
      </div>
    </div>
    {slow && hasRecovery ? <MapRecoveryPanel /> : null}
  </>);
}
