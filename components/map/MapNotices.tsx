import { MapPinned, X } from "lucide-react";
import { Button } from "@/components/ui/button";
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

export function MarkSpotPrompt({ onMark, onDismiss }: { onMark: () => void; onDismiss: () => void }) {
  return (
    <aside className="ukPlaceArrival" aria-label="Save the map centre">
      <MapPinned className="ukPlaceArrivalIcon" size={18} aria-hidden="true" />
      <Button type="button" variant="secondary" onClick={onMark}>Mark this spot</Button>
      <button type="button" className="ukPlaceArrivalDismiss" onClick={onDismiss} aria-label="Dismiss spot suggestion">
        <X size={20} aria-hidden="true" />
      </button>
    </aside>
  );
}
