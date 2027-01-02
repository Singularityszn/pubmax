"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { TableRequestAlternatives } from "@/components/identity/ContributionGateDialog";
import { Button } from "@/components/ui/button";
import { authedActionFetch, compositeActionSignal } from "@/lib/authedFetch";
import { discardBody } from "@/lib/responseBody";
import { tableRequestDayLabel } from "@/lib/tableRequests";
import type { GuestTable, GuestTables } from "@/lib/tableService";
import { firstBookingUrl } from "@/lib/bookingUrl";
import { useDialogEntry } from "@/lib/useDialogEntry";
import { useDismissOnEscape } from "@/lib/useDismissOnEscape";
import { useFocusTrap } from "@/lib/useFocusTrap";
import type { Venue } from "@/lib/venues";

import "./tableRequest.css";

type Refresh = { onRefresh: () => void; checking: boolean };

function canCancel({ outcome, ended, cancellationClosed }: GuestTable) {
  if (ended || cancellationClosed) return false;
  return outcome === null || outcome === "accepted" || outcome === "waitlisted";
}

function MyTable({ venueId, row, onRefresh, checking }: { venueId: string; row: GuestTable } & Refresh) {
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const [stage, setStage] = useState<"idle" | "sure" | "saving" | "failed" | "cancelled">("idle");
  const outcome = stage === "cancelled" ? "cancelled" : row.outcome;
  const description = outcome === "cancelled" ? "Cancelled" : outcome === "declined" ? "Declined"
    : outcome === "came" ? "Visited" : outcome === "missed" ? "Missed"
      : row.ended ? "Table time has passed" : row.confirmed ? "Confirmed" : outcome === "waitlisted" ? "On the waiting list" : "Waiting for the pub";
  const uncertain = stage === "failed" && canCancel(row);
  const withdraw = async () => {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setStage("saving");
    try {
      const response = await authedActionFetch("/api/table-requests", {
        method: "PATCH", headers: { "content-type": "application/json" },
        signal: compositeActionSignal([controller.signal, AbortSignal.timeout(10_000)]),
        body: JSON.stringify({ venueId, withdraw: row.id }),
      }, { requiresIdentity: true });
      if (!response.ok) discardBody(response);
      else if ((await response.json())?.saved === true) {
        setStage("cancelled");
        return;
      }
    } catch {
      // The write can commit even if its reply never arrives.
    } finally {
      pending.current = null;
    }
    if (controller.signal.aborted) return;
    setStage("failed");
    onRefresh();
  };
  return (
    <div className="tableRequestForm">
      <strong>{tableRequestDayLabel(row.date)} at {row.time} · {row.partySize} people</strong>
      <span role="status">{uncertain && checking ? "Loading…" : description}</span>
      {uncertain && !checking && <span role="alert">Couldn&apos;t cancel. Your request is still active. Try again.</span>}
      {canCancel(row) && stage !== "cancelled" && !(uncertain && checking) ? (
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

export default function TableSoonDialog({ origin, venue, onClose, data, onRequest, onRefresh, checking }: {
  origin?: React.RefObject<HTMLElement | null>;
  venue: Venue; onClose: () => void; data?: GuestTables | null; onRequest: () => void;
} & Refresh) {
  const titleId = useId();
  const dialogRef = useRef<HTMLElement | null>(null);
  const leave = useDialogEntry(true, onClose);
  useDismissOnEscape(true, leave, dialogRef, false, true, true);
  useFocusTrap(true, dialogRef, "strict-modal", origin);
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
        {data?.requests.map(row => <MyTable key={row.id} venueId={venue.id} row={row} onRefresh={onRefresh} checking={checking} />)}
        {data?.open ? <Button type="button" variant="secondary" onClick={onRequest}>Ask for another table</Button> :
          <p className="tableRequestSoon" role="status">
            {data === undefined ? "Checking tables…" : data === null ? "Couldn't check tables."
              : "This pub isn't taking requests here."}
          </p>}
        {data === null && <Button type="button" variant="secondary" onClick={onRefresh} disabled={checking}>
          {checking ? "Checking…" : "Try again"}
        </Button>}
        {!data?.open && data !== undefined && (firstBookingUrl(venue.bookingLink) || venue.website) ? (
          <div className="tableRequestSoonNow">
            <p className="tableRequestHint">Ask the pub directly.</p>
            <TableRequestAlternatives venue={venue} />
          </div>
        ) : null}
        <Button type="button" variant="ghost" className="tableRequestClose" onClick={leave}>
          Done
        </Button>
      </section>
    </div>,
    document.body,
  );
}
