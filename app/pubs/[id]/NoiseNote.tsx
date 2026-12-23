"use client";

import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { NOISE_LABELS, NOISE_NOTE_MINUTES, NOISE_NOTE_PREFIX, readNoiseNote, noiseNotePath } from "@/lib/noiseNote";
import { recordShare, shareNightObject } from "@/lib/shareSheet";
import { PRODUCTION_SITE_ORIGIN } from "@/lib/siteUrlConfig.mjs";
import { NOISE_VALUES, type Noise } from "@/lib/visitReports";

const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" });

export default function NoiseNote({ venueId, venueName }: { venueId: string; venueName: string }) {
  const [note, setNote] = useState<ReturnType<typeof readNoiseNote> | "expired">(null);
  const [feedback, setFeedback] = useState("");
  const arrival = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let timer: number | undefined;
    const refresh = () => {
      window.clearTimeout(timer);
      const hash = window.location.hash;
      if (!hash.startsWith(NOISE_NOTE_PREFIX)) {
        setNote(null);
        return;
      }
      const now = Date.now();
      const message = readNoiseNote(hash, venueId, now);
      setNote(message ?? "expired");
      if (message) timer = window.setTimeout(refresh, message.expires - now);
    };
    refresh();
    window.addEventListener("hashchange", refresh);
    window.addEventListener("pageshow", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("hashchange", refresh);
      window.removeEventListener("pageshow", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [venueId]);

  const showing = note !== null;
  useEffect(() => {
    if (!showing) return;
    // The note arrives by link, so the closed group around it opens first.
    const group = arrival.current?.closest("details");
    if (group) group.open = true;
    arrival.current?.scrollIntoView({ block: "center" });
  }, [showing]);

  async function share(noise: Noise, reported: number) {
    setFeedback("");
    const url = PRODUCTION_SITE_ORIGIN + noiseNotePath(venueId, noise, reported);
    const outcome = await shareNightObject({
      title: venueName, text: `Can we hear each other at ${venueName}? My note shows for ${NOISE_NOTE_MINUTES} minutes.`, url, surface: "noise",
    });
    if (outcome !== "failed") return;
    try {
      await navigator.clipboard.writeText(url);
      recordShare("noise", "copy");
      setFeedback("Copied the link.");
    } catch {
      setFeedback("Couldn’t share the note. Try again.");
    }
  }

  return <>
    {note && <div ref={arrival} role="status" className="pubPage__noiseNote">
      <strong>{venueName} · Can we hear each other?</strong>
      {note === "expired" ? <p>This note has expired or the link is invalid.</p> : <>
        <p>{NOISE_LABELS[note.noise]} at {clock.format(note.reported)} UK time.</p>
        <p>One person’s unverified note. It disappears here at {clock.format(note.expires)}.</p>
      </>}
    </div>}
    <details className="ledgerSecondaryActions">
      <summary>Can we hear each other?</summary>
      <p>At the pub now? Pick an answer to share with friends. Anyone with the link can see your answer, the pub and the time.</p>
      <p>The page hides the note after {NOISE_NOTE_MINUTES} minutes. The link still contains your answer.</p>
      <div className="pubPage__noiseOptions">
        {NOISE_VALUES.map((noise) => <Button key={noise} type="button" variant="secondary"
          onClick={() => void share(noise, Date.now())}>{NOISE_LABELS[noise]}</Button>)}
      </div>
      {feedback && <p role="status">{feedback}</p>}
    </details>
  </>;
}
