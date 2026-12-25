"use client";

import dynamic from "next/dynamic";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { authedActionFetch } from "@/lib/authedFetch";
import { londonDayKey } from "@/lib/londonHour";
import { discardBody } from "@/lib/responseBody";

const MatchFixturePicker = dynamic(() => import("@/components/plan/MatchFixturePicker"), {
  loading: () => <p role="status">Checking fixtures…</p>,
});

const FAILED = "That did not send. Try again.";

const KINDS = { event: "Quiz or event", deal: "Deal", match: "Match" } as const;
type Kind = keyof typeof KINDS;

/** A quiz, a deal or a match, sent to the same review as every other word from the pub. */
export default function PubNights({ venueId }: { venueId: string }) {
  /** The London day the form opened on, or null while it is shut. */
  const [today, setToday] = useState<string | null>(null);
  const [kind, setKind] = useState<Kind>("event");
  const [fixture, setFixture] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
        discardBody(response);
        setToday(null);
        setSent(true);
        setFixture("");
      } else setError(errorMessageFrom(await response.json().catch(() => ({})), FAILED));
    } catch {
      setError(FAILED);
    }
    setSending(false);
  }

  return (
    <section className="businessNights" aria-labelledby="business-nights">
      <h2 id="business-nights">What’s on</h2>
      {sent && !today ? <p role="status">Sent. We check it, then people see it on your pub.</p>
        : <p>Got a quiz, a deal or the football? Tell people, so they pick your pub that night.</p>}
      {today ? (
        <form onSubmit={(event) => void send(event)}>
          <fieldset className="businessChoices">
            <legend className="sr-only">What it is</legend>
            {(Object.keys(KINDS) as Kind[]).map((key) => (
              <label key={key}>
                <input type="radio" name="kind" checked={kind === key} onChange={() => { setKind(key); setError(null); }} />
                {KINDS[key]}
              </label>
            ))}
          </fieldset>
          {kind === "match" ? <MatchFixturePicker value={fixture} onChange={setFixture} disabled={sending} /> : (
            <>
              <label className="businessField">
                {kind === "deal" ? "The deal" : "What’s on"}
                <input name="title" required pattern=".*\S.*" maxLength={120} placeholder={kind === "deal" ? "£4 pints of bitter" : "Quiz night"} />
              </label>
              {kind === "deal" ? (
                <label className="businessField">
                  Times and conditions
                  <input name="details" required pattern=".*\S.*" maxLength={500} placeholder="5pm to 7pm, at the bar" />
                </label>
              ) : (
                <label className="businessField">
                  When
                  <input name="startsAt" required pattern=".*\S.*" maxLength={60} placeholder="Thursdays, 8pm" />
                </label>
              )}
              <label className="businessField">
                {kind === "deal" ? "Which day" : "Date, if it’s one night only"}
                <input name="onDate" type="date" min={today} required={kind === "deal"} />
              </label>
            </>
          )}
          {error ? <p role="alert">{error}</p> : null}
          <div className="businessActions">
            <Button shape="pill" type="submit" variant="secondary" size="large" disabled={sending || (kind === "match" && !fixture)}>
              {sending ? "Sending…" : "Send"}
            </Button>
            <button type="button" className="businessLink" onClick={() => setToday(null)}>Cancel</button>
          </div>
        </form>
      ) : <button type="button" className="businessLink" onClick={() => { setToday(londonDayKey(Date.now())); setError(null); }}>Add what’s on</button>}
    </section>
  );
}
