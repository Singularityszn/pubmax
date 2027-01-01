"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { RowList, RowListItem } from "@/components/ui/row-list";
import { Sheet } from "@/components/ui/sheet";
import { isPubVenueKind } from "@/lib/venueKindFilters";
import { matchesMedia, subscribeMedia } from "@/lib/mediaQuery";
import { useDialogEntry } from "@/lib/useDialogEntry";
import { useDismissOnEscape } from "@/lib/useDismissOnEscape";
import { useFocusTrap } from "@/lib/useFocusTrap";
import type { Venue } from "@/lib/venues";
import SummonMatesDialog from "./SummonMatesDialog";
import "./tableRequest.css";

const DESKTOP = "(min-width: 641px)";
const subscribeDesktop = (onChange: () => void) => subscribeMedia(DESKTOP, onChange);
const desktopSnapshot = () => matchesMedia(DESKTOP);
const serverSnapshot = () => false;

function DesktopPicker({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const titleId = useId();
  useDismissOnEscape(true, onClose, ref, false, false, true);
  useFocusTrap(true, ref, "strict-modal");
  useEffect(() => { ref.current?.focus(); }, []);
  return createPortal(
    <div className="tableRequestBackdrop" onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section ref={ref} className="tableRequestDialog" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        <h2 id={titleId}>{title}</h2>
        {children}
        <Button type="button" variant="secondary" onClick={onClose}>Close</Button>
      </section>
    </div>, document.body,
  );
}

/** The map owns ranking. This adapter preserves its order and sends nothing. */
export default function DestinationSummonPicker({
  destinationName,
  rankedPubs,
  onClose,
}: {
  destinationName: string;
  rankedPubs: readonly Venue[];
  onClose: () => void;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const desktop = useSyncExternalStore(subscribeDesktop, desktopSnapshot, serverSnapshot);
  const leave = useDialogEntry(!selectedId, onClose);
  const pubs = rankedPubs.filter((venue) => isPubVenueKind(venue.kind));
  const selected = pubs.find((venue) => venue.id === selectedId);
  if (selected) return <SummonMatesDialog venue={selected} onClose={onClose} />;
  const title = `Invite friends to ${destinationName}`;
  const content = <>
      <p className="type-meta">Choose a pub.</p>
      {pubs.length ? (
        <RowList label={`Pubs near ${destinationName}`}>
          {pubs.map((venue) => (
            <RowListItem key={venue.id} title={venue.name} trailing={
              <Button type="button" variant="secondary" onClick={() => setSelectedId(venue.id)} aria-label={`Choose ${venue.name}`}>
                Choose
              </Button>
            } />
          ))}
        </RowList>
      ) : <p className="type-meta">No pubs here. Choose another area.</p>}
    </>;
  return desktop ? <DesktopPicker title={title} onClose={leave}>{content}</DesktopPicker>
    : <Sheet kind="venue-list" title={title} onClose={leave}>{content}</Sheet>;
}
