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
import { offerDays } from "@/lib/operatorOffers";
import { londonServiceDayBounds } from "@/lib/whatsOn";

const MatchFixturePicker = lazyPanel(
  () => import("@/components/plan/MatchFixturePicker"),
  "The fixtures did not load.",
  <p role="status">Checking fixtures…</p>,
);

const FAILED = "That did not send. Try again.";

const KINDS = { event: "Quiz or event", deal: "Deal", match: "Match", table: "Table", room: "Private room" } as const;
type Kind = keyof typeof KINDS;

export default function PubNights({ venueId }: { venueId: string }) {
  /** The London night the form opened on, or null while it is shut. */
  const [today, setToday] = useState<string | null>(null);
  const [days, setDays] = useState<string[]>([]);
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
  const opening = kind === "room" || kind === "table";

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
          ...(opening ? { opening: { space: kind, seats: typed.seats, onDate: typed.onDate, time: typed.time, fee: typed.fee } }
            : kind === "match" ? { screening: fixture }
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
      <p>Share an event, a deal or an opening with people looking for a pub.</p>
      <p role="status">{!sent || open ? null : sent === "live" ? "Deal published." : "Sent. We check it before it shows."}</p>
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
          {opening && <fieldset key={kind} className="businessNightFields">
            <legend>Confirm an opening</legend>
            <p>We check it before it shows. It expires 30 minutes after you send it, or at the start time if sooner. Guests must contact you to book.</p>
            <label className="businessField">{kind === "room" ? "Maximum guests" : "Table for"}
              <input type="number" min="1" max="999" name="seats" required />
            </label>
            <label className="businessField">Date
              <input type="date" name="onDate" required min={days[0]} max={days.at(-1)} />
            </label>
            <label className="businessField">Start time (UK)
              <input type="time" name="time" min="08:00" required />
            </label>
            {kind === "room" && <label className="businessField">Room hire fee (£), enter 0 if free
              <input type="number" min="0" max="99999.99" step="0.01" name="fee" required />
            </label>}
          </fieldset>}
          <fieldset className="businessNightFields" hidden={opening || kind === "match"} disabled={opening || kind === "match"}>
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
              {sending ? "Sending…" : kind === "deal" ? "Publish deal" : "Send"}
            </Button>
            <button type="button" className="businessLink" onClick={() => setToday(null)}>Cancel</button>
          </div>
        </form>
      ) : <button ref={add} type="button" className="businessLink" onClick={() => { setDays(offerDays(Date.now())); setToday(londonDayKey(Date.parse(londonServiceDayBounds(Date.now()).start))); setError(null); }}>Add what’s on</button>}
    </section>
  );
}
