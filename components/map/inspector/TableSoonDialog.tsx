"use client";

import { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";

import { TableRequestAlternatives } from "@/components/identity/ContributionGateDialog";
import { Button } from "@/components/ui/button";
import { firstBookingUrl } from "@/lib/bookingUrl";
import { useDismissOnEscape } from "@/lib/useDismissOnEscape";
import { useFocusTrap } from "@/lib/useFocusTrap";
import type { Venue } from "@/lib/venues";

import "./tableRequest.css";

export default function TableSoonDialog({ venue, onClose }: { venue: Venue; onClose: () => void }) {
  const titleId = useId();
  const dialogRef = useRef<HTMLElement | null>(null);
  useDismissOnEscape(true, onClose, dialogRef, false, true, true);
  useFocusTrap(true, dialogRef, "strict-modal");
  useEffect(() => {
    dialogRef.current?.focus({ preventScroll: true });
  }, []);

  return createPortal(
    <div className="tableRequestBackdrop" role="presentation">
      <section
        ref={dialogRef}
        className="tableRequestDialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <h2 id={titleId}>Tables are coming soon</h2>
        <p className="tableRequestSoon">
          You’ll be able to book a table at a pub right here. We’re talking to pubs now, and we’ll open PUBMAXX up to them
          soon.
        </p>
        {firstBookingUrl(venue.bookingLink) || venue.website ? (
          <div className="tableRequestSoonNow">
            <p className="tableRequestHint">Until then, ask the pub itself.</p>
            <TableRequestAlternatives venue={venue} />
          </div>
        ) : null}
        <Button type="button" variant="ghost" className="tableRequestClose" onClick={onClose}>
          Done
        </Button>
      </section>
    </div>,
    document.body,
  );
}
