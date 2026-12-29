"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { TableRequestAlternatives } from "@/components/identity/ContributionGateDialog";
import { Button } from "@/components/ui/button";
import { authedActionFetch } from "@/lib/authedFetch";
import { discardBody } from "@/lib/responseBody";
import { tableRequestDayLabel } from "@/lib/tableRequests";
import type { GuestTable, GuestTables } from "@/lib/tableService";
import { firstBookingUrl } from "@/lib/bookingUrl";
import { useDismissOnEscape } from "@/lib/useDismissOnEscape";
import { useFocusTrap } from "@/lib/useFocusTrap";
import type { Venue } from "@/lib/venues";

import "./tableRequest.css";

function MyTable({ venueId, row }: { venueId: string; row: GuestTable }) {
  const [stage, setStage] = useState<"idle" | "sure" | "saving" | "failed" | "cancelled">("idle");
  const outcome = stage === "cancelled" ? "cancelled" : row.outcome;
  const description = outcome === "cancelled" ? "Cancelled" : outcome === "declined" ? "Declined"
    : outcome === "waitlisted" ? "On the waiting list" : outcome === "came" ? "Visited"
      : outcome === "missed" ? "Missed" : row.confirmed ? "Confirmed" : "Waiting for the pub";
  const withdraw = async () => {
    setStage("saving");
    try {
      const response = await authedActionFetch("/api/table-requests", {
        method: "PATCH", headers: { "content-type": "application/json" },
        body: JSON.stringify({ venueId, withdraw: row.id }),
      }, { requiresIdentity: true });
      discardBody(response);
      setStage(response.ok ? "cancelled" : "failed");
    } catch {
      setStage("failed");
    }
  };
  return (
    <div className="tableRequestForm">
      <strong>{tableRequestDayLabel(row.date)} at {row.time} · {row.partySize} people</strong>
      <span role="status">{description}</span>
      {stage === "failed" && <span role="alert">Check your request again before you retry.</span>}
      {outcome === null || outcome === "accepted" || outcome === "waitlisted" ? (
        stage === "sure" ? <div className="tableRequestRow">
          <Button type="button" variant="secondary" onClick={() => void withdraw()}>Yes, cancel</Button>
          <Button type="button" variant="ghost" onClick={() => setStage("idle")}>Keep it</Button>
        </div> : <Button type="button" variant="secondary" disabled={stage === "saving"} onClick={() => setStage("sure")}>
          {row.confirmed ? "Cancel table" : "Cancel request"}
        </Button>
      ) : null}
    </div>
  );
}

export default function TableSoonDialog({ venue, onClose, data, onRequest }: {
  venue: Venue; onClose: () => void; data?: GuestTables | null; onRequest: () => void;
}) {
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
        <h2 id={titleId}>Tables at {venue.name}</h2>
        {data?.requests.map(row => <MyTable key={row.id} venueId={venue.id} row={row} />)}
        {data?.open ? <Button type="button" variant="secondary" onClick={onRequest}>Ask for another table</Button> :
          <p className="tableRequestSoon" role="status">
            {data === undefined ? "Checking tables…" : data === null ? "We could not check tables just now."
              : "This pub does not take new requests here."}
          </p>}
        {!data?.open && data !== undefined && (firstBookingUrl(venue.bookingLink) || venue.website) ? (
          <div className="tableRequestSoonNow">
            <p className="tableRequestHint">Ask the pub directly.</p>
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
