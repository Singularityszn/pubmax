"use client";

import { CircleAlert } from "lucide-react";

export default function MapPintDropsUnavailable({ retrying, onRetry }: { retrying: boolean; onRetry: () => void }) {
  return (
    <aside className="ukPlaceArrival" role="status" aria-live="polite">
      <CircleAlert className="ukPlaceArrivalIcon" size={16} aria-hidden="true" />
      <span className="ukPlaceArrivalCopy">Pint Drops could not load. Some recent prices may be missing.</span>
      <button type="button" className="ukPlaceArrivalDismiss" onClick={onRetry} disabled={retrying}>{retrying ? "Retrying…" : "Retry"}</button>
    </aside>
  );
}
