"use client";

import { useEffect, useRef, useState } from "react";

import PubSentNights from "@/components/business/PubSentNights";
import { useBusinessRead } from "@/components/business/useBusinessRead";
import { lazyPanel } from "@/components/map/lazyPanel";
import { Button } from "@/components/ui/button";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { authedActionFetch } from "@/lib/authedFetch";
import type { SentNight } from "@/lib/businessNights";
import { londonDayKey } from "@/lib/londonHour";
import { londonServiceDayBounds } from "@/lib/whatsOn";

const MatchFixturePicker = lazyPanel(
  () => import("@/components/plan/MatchFixturePicker"),
  "The fixtures did not load.",
  <p role="status">Checking fixtures…</p>,
);

const FAILED = "That did not send. Try again.";

const KINDS = { event: "Quiz or event", deal: "Deal", match: "Match" } as const;
type Kind = keyof typeof KINDS;

/** A quiz, a deal or a match, sent to the same review as every other word from the pub. */
export default function PubNights({ venueId }: { venueId: string }) {
  /** The London night the form opened on, or null while it is shut. */
  const [today, setToday] = useState<string | null>(null);
  const [kind, setKind] = useState<Kind>("event");
  const [fixture, setFixture] = useState("");
  const [sending, setSending] = useState(false);
  /** What happened to the last thing sent: it is showing, or it waits for us. */
  const [sent, setSent] = useState<"live" | "waiting" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const sentList = useBusinessRead<{ nights: SentNight[] }>(`/api/business/nights?venueId=${encodeURIComponent(venueId)}`, 60_000);

  const form = useRef<HTMLFormElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  const open = today !== null;

  // The control that was pressed goes away, so focus moves to what replaced it.
  useEffect(() => {
    if (open) form.current?.querySelector<HTMLInputElement>("input:checked")?.focus();
    else if (wasOpen.current) add.current?.focus();
    wasOpen.current = open;
  }, [open]);

  async function send(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    const typed = Object.fromEntries(new FormData(event.currentTarget));
    setSending(true);
    setError(null);
    try {
      const response = await authedActionFetch("/api/operator-proposals", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          venueId,
          ...(kind === "match" ? { screening: fixture }
            : kind === "deal" ? { type: "offer", payload: { title: typed.title, body: typed.details, onDate: typed.onDate, oneDay: true } }
            : { type: "event", payload: { title: typed.title, startsAt: typed.startsAt, onDate: typed.onDate } }),
        }),
      }, { requiresIdentity: true });
      if (response.ok) {
        const filed: { proposal?: { status?: string } } = await response.json().catch(() => ({}));
        setToday(null);
        setSent(filed.proposal?.status === "accepted" ? "live" : "waiting");
        setFixture("");
        sentList.refresh();
      } else setError(errorMessageFrom(await response.json().catch(() => ({})), FAILED));
    } catch {
      setError(FAILED);
    }
    setSending(false);
  }

  return (
    <section className="businessNights" aria-labelledby="business-nights">
      <h2 id="business-nights">What’s on</h2>
      <p>Got a quiz, a deal or the football? People see it when they open your pub on the map. Add a date and it shows on Tonight that day too.</p>
      <p role="status">{!sent || open ? null : sent === "live" ? "It’s showing now." : "Sent. We check it before it shows."}</p>
      <PubSentNights venueId={venueId} read={sentList} />
      {open ? (
        <form ref={form} onSubmit={(event) => void send(event)}>
          <fieldset className="businessChoices">
            <legend className="sr-only">What it is</legend>
            {(Object.keys(KINDS) as Kind[]).map((key) => (
              <label key={key}>
                <input type="radio" name="kind" checked={kind === key} onChange={() => { setKind(key); setError(null); }} />
                {KINDS[key]}
              </label>
            ))}
          </fieldset>
          {kind === "match" ? <MatchFixturePicker value={fixture} onChange={setFixture} disabled={sending} /> : null}
          <fieldset className="businessNightFields" hidden={kind === "match"} disabled={kind === "match"}>
            <label className="businessField">
              {kind === "deal" ? "The deal" : "What’s on"}
              <input name="title" required pattern=".*\S.*" maxLength={120} placeholder={kind === "deal" ? "£4 pints of bitter" : "Quiz night"} />
            </label>
            {kind === "deal" ? (
              <label key="details" className="businessField">
                Times and conditions
                <input name="details" required pattern=".*\S.*" maxLength={500} placeholder="5pm to 7pm, at the bar" />
              </label>
            ) : (
              <label key="when" className="businessField">
                When
                <input name="startsAt" required pattern=".*\S.*" maxLength={60} placeholder="Thursdays, 8pm" />
              </label>
            )}
            <label className="businessField">
              {kind === "deal" ? "Which day" : "Date, if it’s one night only"}
              <input name="onDate" type="date" min={today} required={kind === "deal"} />
            </label>
          </fieldset>
          {error ? <p role="alert">{error}</p> : null}
          <div className="businessActions">
            <Button shape="pill" type="submit" variant="secondary" size="large" disabled={sending || (kind === "match" && !fixture)}>
              {sending ? "Sending…" : "Send"}
            </Button>
            <button type="button" className="businessLink" onClick={() => setToday(null)}>Cancel</button>
          </div>
        </form>
      ) : <button ref={add} type="button" className="businessLink" onClick={() => { setToday(londonDayKey(Date.parse(londonServiceDayBounds(Date.now()).start))); setError(null); }}>Add what’s on</button>}
    </section>
  );
}
