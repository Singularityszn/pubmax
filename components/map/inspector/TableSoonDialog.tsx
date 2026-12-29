"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { TableRequestAlternatives } from "@/components/identity/ContributionGateDialog";
import { Button } from "@/components/ui/button";
import { authedActionFetch, compositeActionSignal } from "@/lib/authedFetch";
import { discardBody } from "@/lib/responseBody";
import { tableRequestDayLabel } from "@/lib/tableRequests";
import type { GuestTable, GuestTables } from "@/lib/tableService";
import { subscribeVisiblePolling } from "@/lib/visiblePolling";
import { firstBookingUrl } from "@/lib/bookingUrl";
import { useDismissOnEscape } from "@/lib/useDismissOnEscape";
import { useFocusTrap } from "@/lib/useFocusTrap";
import type { Venue } from "@/lib/venues";

import "./tableRequest.css";

type Refresh = { onRefresh: () => void; checking: boolean };

function canCancel({ outcome }: GuestTable) {
  return outcome === null || outcome === "accepted" || outcome === "waitlisted";
}

function MyTable({ venueId, row, onRefresh, checking }: { venueId: string; row: GuestTable } & Refresh) {
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const [stage, setStage] = useState<"idle" | "sure" | "saving" | "failed" | "cancelled">("idle");
  const outcome = stage === "cancelled" ? "cancelled" : row.outcome;
  const description = outcome === "cancelled" ? "Cancelled" : outcome === "declined" ? "Declined"
    : outcome === "waitlisted" ? "On the waiting list" : outcome === "came" ? "Visited"
      : outcome === "missed" ? "Missed" : row.confirmed ? "Confirmed" : "Waiting for the pub";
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
      <span role="status">{uncertain && checking ? "Checking your table…" : description}</span>
      {uncertain && !checking && <span role="alert">Your request is still active. Try cancelling again.</span>}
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

export default function TableSoonDialog({ venue, onClose, data, onRequest, onRefresh, checking }: {
  venue: Venue; onClose: () => void; data?: GuestTables | null; onRequest: () => void;
} & Refresh) {
  const active = data?.requests.some(row => row.outcome !== "cancelled");
  useEffect(() => {
    if (active) return subscribeVisiblePolling(onRefresh, 30_000, () => {}, 0);
  }, [active, onRefresh]);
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
        {data?.requests.map(row => <MyTable key={row.id} venueId={venue.id} row={row} onRefresh={onRefresh} checking={checking} />)}
        {data?.open ? <Button type="button" variant="secondary" onClick={onRequest}>Ask for another table</Button> :
          <p className="tableRequestSoon" role="status">
            {data === undefined ? "Checking tables…" : data === null ? "We could not check tables just now."
              : "This pub does not take new requests here."}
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
        <Button type="button" variant="ghost" className="tableRequestClose" onClick={onClose}>
          Done
        </Button>
      </section>
    </div>,
    document.body,
  );
}
