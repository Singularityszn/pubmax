import { useLayoutEffect, useRef } from "react";
import { ICON_SIZE } from "@/lib/iconScale";
import { Footprints, Route as RouteIcon, TrainFront, X } from "lucide-react";
import type { CuratedWalk } from "@/lib/curatedWalk";
import "./walkRouteGap.css";

export function showMappedRouteChip(input: {
  mobile: boolean; mapped: boolean; mode: string; stopCount: number; crawl: { walk?: CuratedWalk } | null; planningOpen: boolean;
}): boolean {
  // A phone plans from Layers, so its map shows the bar only for a crawl
  // link, which has no other way to list its stops or leave. A fixed walk's
  // bar waits while its planner is open at every width.
  const waits = input.mobile ? !input.crawl || input.planningOpen : Boolean(input.crawl?.walk) && input.planningOpen;
  return !waits && (input.mapped || (input.mode === "build" && input.stopCount === 1));
}

// The phone camera reads the stage directly. The desktop budget card
// lives outside the stage, so it needs the same measurement on the body.
function useChipHeight() {
  const chip = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = chip.current;
    const stage = node?.closest<HTMLElement>(".mapStage");
    if (!node || !stage || typeof ResizeObserver === "undefined") return;
    const body = node.ownerDocument.body;
    const measure = () => {
      const height = `${Math.ceil(node.getBoundingClientRect().height)}px`;
      stage.style.setProperty("--route-chip-height", height);
      body.style.setProperty("--route-chip-height", height);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => {
      observer.disconnect();
      stage.style.removeProperty("--route-chip-height");
      body.style.removeProperty("--route-chip-height");
    };
  }, []);
  return chip;
}

/** Where no route chip stands, a missing street path is still said, in one line. */
export function WalkRouteGap({ children }: { children: string }) {
  return <div ref={useChipHeight()} className="mappedRouteChip walkRouteGap" role="status">{children}</div>;
}

// "N stops mapped" chip with edit / last-train / hide actions. Global CSS
// (mappedRouteChip) is already imported by PubMap, which owns the guard.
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
  const chip = useChipHeight();
  // One stop has no walk of its own, so the words are about the plan on the map beside it.
  const note = walkRouteNote && stopCount === 1
    ? `Your plan: ${walkRouteNote.charAt(0).toLowerCase()}${walkRouteNote.slice(1)}` : walkRouteNote;
  return (
    // An exempt surface of the desktop venue drawer's focus trap
    // (lib/useFocusTrap.ts): the chip stays pressable while a pub is open.
    <div
      ref={chip}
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
        {note ? <span className="walkRouteNote">{note}</span> : null}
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
        <TrainFront size={ICON_SIZE.control} aria-hidden="true" />
      </button> : null}
      {onHide ? <button type="button" onClick={onHide} aria-label="Hide mapped crawl">
        <X size={ICON_SIZE.control} aria-hidden="true" />
      </button> : null}
    </div>
  );
}
