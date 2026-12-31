import { pubListHeading } from "@/lib/mapDisplayName";

import "./mapSplitListOpening.css";

/** What the list says until it knows what is in view. */
export const MAP_LIST_COUNTING = "Counting them up…";

/** The heading and count line of the list beside the map. */
export function MapSplitListHeadline({ status, placeName }: { status: string; placeName?: string | null }) {
  return (
    <div className="mapSplitListHeadline">
      <h2 className="mapSplitListTitle">{pubListHeading(placeName)}</h2>
      <p className="mapSplitListCount" role="status" aria-live="polite">{status}</p>
    </div>
  );
}

/** The list's head before its rows, for the document and for the list's own chunk load. */
export function MapSplitListOpeningHead() {
  return (
    <header className="mapSplitListHead">
      <MapSplitListHeadline status={MAP_LIST_COUNTING} />
    </header>
  );
}
