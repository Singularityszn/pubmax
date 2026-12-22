import { useDeferredValue, useState, type ReactNode } from "react";

import type { VenueKind } from "@/lib/venueKinds";
import { overviewFold, type OverviewFoldKey } from "@/lib/venueOverviewFolds";

/**
 * One of the Overview's five folds (lib/venueOverviewFolds.ts). The label, the
 * hint and default state come from the table. The compact phone version uses
 * short labels and starts closed because the price is already in the footer.
 *
 * The body stays mounted after the first render. A fold with nothing to show
 * renders nothing, summary included. `present` is the caller's answer for what
 * it knows at render; a body whose every block answered empty later is hidden
 * by `venueSheet.css` (`:has`), so a shut fold never names an empty room.
 *
 * `openOnMount` is a caller asking for this fold by name (the route end's
 * "check the last train" door). The caller keys the fold by that request, so
 * each new ask mounts it open and a reader can still shut it afterwards.
 */
export default function OverviewFold({
  foldKey,
  venueKind,
  present = true,
  openOnMount = false,
  compact = false,
  drinkNoun = null,
  children,
}: {
  foldKey: OverviewFoldKey;
  venueKind?: VenueKind;
  present?: boolean;
  openOnMount?: boolean;
  compact?: boolean;
  /** The map's selected drink, when it is not the pint. */
  drinkNoun?: string | null;
  children: ReactNode;
}) {
  const fold = overviewFold(foldKey, venueKind, drinkNoun);
  const [open, setOpen] = useState(openOnMount || (!compact && fold.defaultOpen));
  // Keep closed phone details off the urgent pin tap. Open requests and
  // price entry must work immediately, even before the background render.
  const immediate = !compact || open || foldKey === "price";
  const ready = useDeferredValue(true, immediate);
  if (!present || (!immediate && !ready)) return null;
  return (
    <details
      id={`venueFold-${fold.key}`}
      className="venueOverviewFold"
      data-overview-fold={fold.key}
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="venueOverviewFoldSummary">
        <span className="venueOverviewFoldLabel">{compact && foldKey === "price" ? "Price details" : fold.label}</span>
        {!compact ? <span className="venueOverviewFoldHint">{fold.hint}</span> : null}
      </summary>
      <div className="venueOverviewFoldBody">{children}</div>
    </details>
  );
}
