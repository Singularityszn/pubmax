"use client";

import Link from "next/link";
import { useState } from "react";

export type OperatorProposalRow = {
  id: string;
  venueId: string;
  /** The pub's name as the server reads it, or null when it cannot. */
  venueName?: string | null;
  type: "correction" | "event" | "offer" | "response";
  payload: { title?: string; body?: string; field?: string; startsAt?: string; onDate?: string };
  status: "pending" | "accepted" | "declined";
  createdAt: string;
};

const REASON_MAX = 200;

/** "Sun 27 Dec": the one day an event or a deal is for. Noon UTC on that date is inside the London day. */
function onDay(onDate: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", weekday: "short", day: "numeric", month: "short" })
    .format(new Date(`${onDate}T12:00:00Z`));
}

/**
 * One thing a pub sent, as the moderator decides it. A reason typed here is what the pub reads after a decline.
 * A deal the pub published itself is already showing, so the only decision left is to take it down.
 */
export default function OperatorProposalCard({ proposal: p, busy, onDecide }: {
  proposal: OperatorProposalRow;
  busy: boolean;
  onDecide: (id: string, action: "accept" | "decline", note?: string) => void;
}) {
  const [reason, setReason] = useState("");
  const live = p.status === "accepted";
  return (
    <article className="admin-card">
      <div className="admin-card-head">
        <span className="admin-handle">{p.venueName ?? p.venueId}</span>
        <span className="admin-report">{p.type}</span>
      </div>
      <p className="admin-note">
        {p.payload.field ? <strong>{p.payload.field}: </strong> : null}
        {p.payload.title ? <strong>{p.payload.title} </strong> : null}
        {p.payload.startsAt ? <em>({p.payload.startsAt}) </em> : null}
        {p.payload.body ?? ""}
      </p>
      <div className="admin-meta">
        {p.payload.onDate ? <span>For {onDay(p.payload.onDate)} only</span> : null}
        <Link className="admin-venue-link" href={`/pubs/${encodeURIComponent(p.venueId)}#ledger`}>
          Open the ledger
        </Link>
        <span>Proposed: {new Date(p.createdAt).toLocaleString()}</span>
      </div>
      <label className="admin-field">
        {live ? "Why are you taking this down? The pub reads your reason." : "Reason, if you decline. The pub reads it."}
        <input value={reason} maxLength={REASON_MAX} onChange={(event) => setReason(event.target.value)} />
      </label>
      <div className="admin-actions">
        {live ? null : (
          <button className="admin-btn admin-restore" onClick={() => onDecide(p.id, "accept")} disabled={busy}>
            {busy ? "Working…" : "Accept"}
          </button>
        )}
        <button className="admin-btn admin-keep" onClick={() => onDecide(p.id, "decline", reason.trim() || undefined)} disabled={busy || (live && !reason.trim())}>
          {busy ? "Working…" : live ? "Take down" : "Decline"}
        </button>
      </div>
    </article>
  );
}
