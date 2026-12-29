import { createPortal } from "react-dom";
import type { Map as LiveMap } from "maplibre-gl";
import { ICON_SIZE } from "@/lib/iconScale";
import { LocateOff, MapPin, MapPinned, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { canonicalBundledVenueId } from "@/lib/bundledVenueAliases";
import { closedPubsLine } from "@/lib/verifiedClosedPubs";
import { mapSelectionNoticeCopy, type MapSelectionNotice } from "@/lib/pubMap";

export function SelectionNotice({ notice, retiredName, onDismiss }: {
  notice: MapSelectionNotice; retiredName: string | null; onDismiss: () => void;
}) {
  return (
    <aside className="ukPlaceArrival" role="status" aria-live="polite"
      data-testid={notice === "unknown" ? "unknown-map-selection" : notice === "retired" ? "retired-map-selection" : "map-selection-lookup-failed"}>
      <MapPinned className="ukPlaceArrivalIcon" size={16} aria-hidden="true" />
      <span className="ukPlaceArrivalCopy"><strong>{mapSelectionNoticeCopy(notice, retiredName)}</strong></span>
      <button type="button" className="ukPlaceArrivalDismiss" onClick={onDismiss} aria-label="Dismiss pub lookup note">
        <X size={20} aria-hidden="true" />
      </button>
    </aside>
  );
}

/** Why a location request failed. The phone map says it above its dock, and the open planner beside its own button. */
export function NearMeNotice({ message, onDismiss }: { message: string; onDismiss: () => void }) {
  return (
    <aside className="ukPlaceArrival" role="alert">
      <LocateOff className="ukPlaceArrivalIcon" size={16} aria-hidden="true" />
      <span className="ukPlaceArrivalCopy">{message}</span>
      <button type="button" className="ukPlaceArrivalDismiss" onClick={onDismiss} aria-label="Dismiss the location message">
        <X size={20} aria-hidden="true" />
      </button>
    </aside>
  );
}

export type ClosedStops = { ids: string[]; crawlClosed: boolean };

/** A crawl link that names closed pubs: which ones, and what became of the crawl. */
export function ClosedStopsNotice({ closed, onDismiss }: { closed: ClosedStops; onDismiss: () => void }) {
  const ids = [...new Set(closed.ids.map(canonicalBundledVenueId))];
  return (
    <aside className="ukPlaceArrival" role="status" aria-live="polite">
      <MapPinned className="ukPlaceArrivalIcon" size={16} aria-hidden="true" />
      <span className="ukPlaceArrivalCopy">
        <strong>{closedPubsLine(ids)}</strong>{" "}
        {closed.crawlClosed ? "The crawl in this link has no pubs left." : `We left ${ids.length === 1 ? "it" : "them"} out of this crawl.`}
      </span>
      <button type="button" className="ukPlaceArrivalDismiss" onClick={onDismiss} aria-label="Dismiss closed pub note">
        <X size={20} aria-hidden="true" />
      </button>
    </aside>
  );
}

export function MarkSpotPrompt({ map, onMark, onDismiss }: {
  map: LiveMap; onMark: () => void; onDismiss: () => void;
}) {
  const { top = 0, bottom = 0, left = 0, right = 0 } = map.getPadding();
  return (
    <aside className="ukPlaceArrival" aria-label="Save the map centre">
      {createPortal(
        <MapPin className="mapSpotTarget" size={28} aria-hidden="true" style={{
          top: `calc(50% + ${(top - bottom) / 2}px)`,
          left: `calc(50% + ${(left - right) / 2}px)`,
        }} />,
        map.getContainer(),
      )}
      <MapPinned className="ukPlaceArrivalIcon" size={ICON_SIZE.inline} aria-hidden="true" />
      <Button type="button" variant="secondary" onClick={onMark}>Mark this spot</Button>
      <button type="button" className="ukPlaceArrivalDismiss" onClick={onDismiss} aria-label="Dismiss spot suggestion">
        <X size={20} aria-hidden="true" />
      </button>
    </aside>
  );
}
