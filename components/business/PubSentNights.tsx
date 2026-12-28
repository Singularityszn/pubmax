"use client";

import { useEffect, useRef, useState } from "react";

import type { BusinessRead } from "@/components/business/useBusinessRead";
import { Button } from "@/components/ui/button";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { authedActionFetch } from "@/lib/authedFetch";
import { isOpenSentNight, PUB_END_REASONS, pubEndReasonsFor, sentNightLine, type PubEndReason, type SentNight } from "@/lib/businessNights";
import { offerDayName } from "@/lib/operatorOffers";

import "./businessSent.css";

const FAILED = "That did not save. Try again.";

/** What the pub sent and where each stands. The pub ends its own one here, at once. */
export default function PubSentNights({ venueId, read }: { venueId: string; read: BusinessRead<{ nights: SentNight[] }> }) {
  /** The row whose reasons are open. */
  const [asking, setAsking] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nights = read.data?.nights ?? [];
  const list = useRef<HTMLUListElement>(null);
  const asked = useRef<string | null>(null);

  // The control that was pressed goes away, so focus moves to what replaced it, or to the row when nothing did.
  useEffect(() => {
    const id = asking ?? asked.current;
    const row = id ? list.current?.querySelector<HTMLElement>(`[data-night="${id}"]`) : null;
    (row?.querySelector("button") ?? row)?.focus();
    asked.current = asking;
  }, [asking]);

  async function end(id: string, reason: PubEndReason) {
    setSaving(true);
    setError(null);
    try {
      const response = await authedActionFetch("/api/business/nights", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ venueId, id, reason }),
      }, { requiresIdentity: true });
      if (response.ok) {
        setAsking(null);
        read.change((held) => ({
          nights: held.nights.map((night) => night.id === id ? { ...night, state: "withdrawn", why: PUB_END_REASONS[reason] } : night),
        }));
      } else setError(errorMessageFrom(await response.json().catch(() => ({})), FAILED));
      read.refresh();
    } catch {
      setError(FAILED);
    }
    setSaving(false);
  }

  if (read.failed && !read.data) {
    return (
      <div className="businessRetry" role="status">
        <p>We could not load what you sent just now.</p>
        <Button shape="pill" type="button" variant="secondary" size="sm" onClick={read.refresh}>Try again</Button>
      </div>
    );
  }
  if (!nights.length) return null;
  const now = read.at;
  return (
    <ul ref={list} className="businessSent" aria-label="What you sent">
      {nights.map((night) => (
        <li key={night.id} data-night={night.id} data-state={night.state} tabIndex={-1}>
          <div>
            <strong>{night.title}</strong>
            <span>{[night.onDate ? offerDayName(night.onDate, now) : null, night.detail].filter(Boolean).join(" · ")}</span>
            <span className="businessSentState">{sentNightLine(night)}</span>
          </div>
          {!isOpenSentNight(night) ? null : asking === night.id ? (
            <div className="businessSentEnd" role="group" aria-label={`End ${night.title}`}>
              {pubEndReasonsFor(night.kind).map((reason) => (
                <Button key={reason} shape="pill" type="button" variant="secondary" size="sm" disabled={saving} onClick={() => void end(night.id, reason)}>
                  {PUB_END_REASONS[reason]}
                </Button>
              ))}
              <button type="button" className="businessLink" disabled={saving} onClick={() => { setAsking(null); setError(null); }}>Keep it</button>
              {error ? <p role="alert">{error}</p> : null}
            </div>
          ) : (
            <button type="button" className="businessLink" aria-label={`End ${night.title}`} onClick={() => { setAsking(night.id); setError(null); }}>
              End it
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
