import { Footprints, Route as RouteIcon, TrainFront, X } from "lucide-react";
import type { CuratedWalk } from "@/lib/curatedWalk";

export function showMappedRouteChip(input: {
  mobile: boolean; mapped: boolean; mode: string; stopCount: number; walk: boolean; planningOpen: boolean;
}): boolean {
  return !input.mobile && (input.mapped || (input.mode === "build" && input.stopCount === 1))
    && (!input.walk || !input.planningOpen);
}

// Presentational "N stops mapped" chip with edit / last-train / hide actions.
// Global CSS (mappedRouteChip) is already imported by PubMap. Extracted
// verbatim from PubMap (F1); the routeMappedActive guard stays in PubMap.
export function MappedRouteChip({
  stopCount,
  totalKm,
  totalMinutes,
  walkRouteNote,
  onEdit,
  onCheckLastTrain,
  onHide,
  walk,
}: {
  stopCount: number;
  totalKm: number;
  totalMinutes: number;
  walkRouteNote?: string;
  onEdit: () => void;
  onCheckLastTrain: () => void;
  onHide?: () => void;
  walk?: CuratedWalk;
}) {
  return (
    // An exempt surface of the desktop venue drawer's focus trap
    // (lib/useFocusTrap.ts): the chip stays pressable while a pub is open.
    <div
      className="mappedRouteChip"
      role="status"
      aria-live="polite"
      data-focus-trap-exempt=""
    >
      <RouteIcon size={16} aria-hidden="true" />
      <div>
        <strong>{stopCount} {stopCount === 1 ? "stop" : "stops"}</strong>
        {stopCount > 1 ? <span>
          <Footprints size={14} aria-hidden="true" />
          Approx. {totalKm.toFixed(1)} km · {totalMinutes} min walk
        </span> : null}
        {stopCount > 1 && walkRouteNote ? <span>{walkRouteNote}</span> : null}
      </div>
      <button type="button" onClick={onEdit}>
        {walk ? "View stops" : "Edit stops"}
      </button>
      {!walk && stopCount > 1 ? <button
        type="button"
        onClick={onCheckLastTrain}
        aria-label="Check last train at final stop"
        title="Last train"
      >
        <TrainFront size={14} aria-hidden="true" />
      </button> : null}
      {onHide ? <button type="button" onClick={onHide} aria-label="Hide mapped crawl">
        <X size={14} aria-hidden="true" />
      </button> : null}
    </div>
  );
}
