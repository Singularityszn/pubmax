"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { comparisonPubLabel, pubReplySummary, type PubChoice } from "@/lib/pubComparisonPresentation";
import { whatsappShareHref } from "@/lib/shareArtifacts";
import { PRODUCTION_SITE_ORIGIN } from "@/lib/siteUrlConfig.mjs";
import "./pubReplyTally.css";

type Alternative = PubChoice & { distances: number[]; mapHref: string };

function ThirdPub({ venues, when }: { venues: PubChoice[]; when: string }) {
  const [pub, setPub] = useState<Alternative | null>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => { request.current?.abort(); request.current = null; }, []);

  async function suggest() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    const timer = window.setTimeout(() => controller.abort(), 10_000);
    setBusy(true);
    setStatus("");
    try {
      const response = await fetch("/api/pub-comparison", {
        method: "POST", body: JSON.stringify({ third: venues.map(venue => venue.id) }),
        headers: { "content-type": "application/json" }, credentials: "omit", referrerPolicy: "no-referrer",
        signal: controller.signal, cache: "no-store",
      });
      const body = await response.json();
      if (!response.ok || !("pub" in body)) throw new Error();
      if (request.current === controller) setPub(body.pub);
    } catch {
      if (request.current === controller) setStatus("Couldn’t check nearby pubs. Your replies are still here.");
    } finally {
      window.clearTimeout(timer);
      if (request.current === controller) {
        request.current = null;
        setBusy(false);
      }
    }
  }

  if (pub === null) return <p role="status">No third pub found within 2 km of both. Try another time.</p>;
  if (!pub) return <>
    <Button type="button" disabled={busy} onClick={() => void suggest()}>{busy ? "Checking nearby…" : "Try a third pub"}</Button>
    {status ? <p role="status">{status}</p> : null}
  </>;
  const name = comparisonPubLabel(pub);
  const text = `How about ${name}${when ? " on " + when : ""}?\n${PRODUCTION_SITE_ORIGIN}/pubs/${encodeURIComponent(pub.id)}`;
  return <div className="pubPairThird">
    <h3>📍 {name}</h3>
    <p>{pub.distances.map((km, i) => `${Math.round(km * 1000)} m from ${venues[i]?.name}`).join(" · ")} in a straight line.</p>
    <a href={pub.mapHref}>See on map</a>
    <p>Check the walk, access and hours. Ask again before you settle on it.</p>
    <div className="pubComparisonActions">
      <Button type="button" variant="secondary" onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setStatus("New question copied.");
        } catch { setStatus("Select the question below to copy it."); }
      }}>Copy new question</Button>
      <a href={whatsappShareHref(text)} rel="noopener noreferrer" target="_blank">Ask on WhatsApp</a>
    </div>
    {status ? <p role="status">{status}</p> : null}
    {status && <textarea aria-label="New question" value={text} readOnly />}
  </div>;
}

const answers = ["1 only", "2 only", "Either", "Neither"];

export default function PubReplyTally({ venues, when }: { venues: PubChoice[]; when: string }) {
  const [replies, setReplies] = useState<number[]>([]);
  const counts: [number, number, number, number] = [0, 0, 0, 0];
  for (const index of replies) counts[index] = (counts[index] ?? 0) + 1;
  const summary = pubReplySummary(counts);
  return <details className="pubPairTally">
    <summary>Count replies from your chat</summary>
    <p>Tap once per reply. Only you see this tally. Changing the time clears it.</p>
    <div className="pubPairAnswers">
      {answers.map((answer, index) => (
        <Button key={answer} type="button" variant="secondary" onClick={() => setReplies(current => [...current, index])}>
          {answer}{counts[index] ? ` · ${counts[index]}` : ""}
        </Button>
      ))}
    </div>
    <div role="status" className="pubPairScores">
      {venues.map((pub, index) => <div key={pub.id}>
        <strong>{index + 1}. {pub.name}</strong>
        {summary ? <span>{index === 0 ? summary.first : summary.second} of {summary.count} can make it</span> : null}
      </div>)}
    </div>
    {summary ? <div className="pubComparisonActions">
      <Button type="button" variant="ghost" onClick={() => setReplies(current => current.slice(0, -1))}>Undo last reply</Button>
      <Button type="button" variant="ghost" onClick={() => setReplies([])}>Clear tally</Button>
    </div> : null}
    {summary?.split ? <ThirdPub venues={venues} when={when} /> : null}
  </details>;
}
