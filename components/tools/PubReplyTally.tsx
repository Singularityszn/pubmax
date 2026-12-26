"use client";

import { useEffect, useRef, useState } from "react";
import VenueImage from "@/components/media/VenueImage";
import { Button } from "@/components/ui/button";
import { comparisonDrinkKey } from "@/lib/pubComparison";
import { comparisonMoney, comparisonPubLabel, pubReplySummary, type PubChoice } from "@/lib/pubComparisonPresentation";
import { whatsappShareHref } from "@/lib/shareArtifacts";
import { PRODUCTION_SITE_ORIGIN } from "@/lib/siteUrlConfig.mjs";
import { ukMeetingTime } from "@/lib/ukMeetingTime";
import { fetchPubComparison } from "@/lib/usePubComparisonCatalogue";
import "./pubReplyTally.css";

type Alternative = PubChoice & { distances: number[]; mapHref: string };

function label(pub: PubChoice, pair: PubChoice[]) {
  return pair[0]?.name === pair[1]?.name ? comparisonPubLabel(pub) : pub.name;
}

function CheckOrder({ id, items }: { id: string; items: NonNullable<PubChoice["items"]> }) {
  const firstChoicesOnly = items.some(item => item.requested.alternativeLabel);
  const [result, setResult] = useState("");
  const [busy, setBusy] = useState(false);
  const current = useRef<AbortController | null>(null);
  useEffect(() => () => { current.current?.abort(); current.current = null; }, []);

  async function check() {
    if (current.current) return;
    const controller = new AbortController();
    current.current = controller;
    const timer = window.setTimeout(() => controller.abort(), 10_000);
    setBusy(true);
    const order = items.map(({ requested: { category, drinkLabel, serving, quantity } }) =>
      ({ category, drinkLabel, serving, quantity }));
    try {
      const response = await fetchPubComparison({ venueIds: [id], order }, controller.signal);
      const pub = response.venues[0];
      if (controller.signal.aborted || !pub || pub.id !== id || pub.readUnavailable) throw new Error();
      if (pub.items.length !== order.length || pub.items.some(({ requested }, i) =>
        requested.quantity !== order[i]!.quantity || comparisonDrinkKey(requested) !== comparisonDrinkKey(order[i]!))) {
        throw new Error("Order changed");
      }
      const complete = pub.items.every(item => item.status === "matched" && !item.substituted);
      setResult(complete && pub.totalPence !== null
        ? `${firstChoicesOnly ? "First choices" : "Your order"} here: ${comparisonMoney(pub.totalPence, pub.id)}.`
        : firstChoicesOnly ? "No price for all first choices here." : "No price for the full order here.");
    } catch {
      if (current.current === controller) setResult("Couldn’t check your order. Try again.");
    } finally {
      window.clearTimeout(timer);
      if (current.current === controller) {
        current.current = null;
        setBusy(false);
      }
    }
  }

  return <div>
    <Button type="button" variant="secondary" disabled={busy} onClick={() => void check()}>
      {busy ? "Checking…" : firstChoicesOnly ? "Check first choices here" : "Check my order here"}
    </Button>
    {result ? <p role="status">{result}</p> : null}
  </div>;
}

type Question = { venues: PubChoice[]; when: string; time: string };

function CopyMeetup({ venues, time }: Pick<Question, "venues" | "time">) {
  const [status, setStatus] = useState("");
  const [manual, setManual] = useState("");
  const [busy, setBusy] = useState(false);

  async function copy(pub: PubChoice) {
    if (busy) return;
    setManual("");
    const when = time ? ukMeetingTime(time) : "";
    if (when === null) {
      setStatus("Choose a future UK time.");
      return;
    }
    const text = [
      `📍 ${comparisonPubLabel(pub)}`,
      when,
      `${PRODUCTION_SITE_ORIGIN}/pubs/${encodeURIComponent(pub.id)}`,
    ].filter(Boolean).join("\n");
    setBusy(true);
    setStatus("");
    try {
      await navigator.clipboard.writeText(text);
      setStatus(`Meetup copied for ${comparisonPubLabel(pub)}.`);
    } catch {
      setManual(text);
      setStatus("Select the meeting details to copy them.");
    } finally {
      setBusy(false);
    }
  }

  return <>
    <div className="pubComparisonActions">
      {venues.map((pub, index) => {
        const action = venues.length === 1 ? "Copy meetup" : `Copy meetup ${index + 1}`;
        return <Button key={pub.id} type="button" disabled={busy}
          aria-label={`${action} at ${comparisonPubLabel(pub)}`} onClick={() => void copy(pub)}>
          {action}
        </Button>;
      })}
    </div>
    {status ? <p role="status">{status}</p> : null}
    {manual ? <textarea aria-label="Meeting details" value={manual} readOnly /> : null}
  </>;
}

function ThirdPub({ venues, when, time }: Question) {
  const [pub, setPub] = useState<Alternative | null>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [manual, setManual] = useState(false);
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
      if (controller.signal.aborted || !response.ok || !("pub" in body)) throw new Error();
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

  function canAsk() {
    if (!time || ukMeetingTime(time)) return true;
    setManual(false);
    setStatus("Choose a future UK time.");
    return false;
  }

  if (pub === null) return <p role="status">No third pub found within 2 km of both. Try a different pair.</p>;
  if (!pub) return <>
    <Button type="button" disabled={busy} onClick={() => void suggest()}>{busy ? "Checking nearby…" : "Try a third pub"}</Button>
    {status ? <p role="status">{status}</p> : null}
  </>;
  const name = comparisonPubLabel(pub);
  const text = `How about ${name}${when ? " on " + when : ""}?\n${PRODUCTION_SITE_ORIGIN}/pubs/${encodeURIComponent(pub.id)}`;
  const items = venues[0]?.items;
  return <div className="pubPairThird">
    <div className="pubPairSign" aria-hidden="true">
      <VenueImage sources={[]} alt="" venueName={pub.name} venueArea={pub.borough} />
    </div>
    <h3>📍 {name}</h3>
    <p>{venues.map((venue, i) => `${Math.round(pub.distances[i]! * 1000)} m from ${label(venue, venues)}`).join(" · ")} in a straight line.</p>
    <a href={pub.mapHref} target="_blank" rel="noopener noreferrer">See on map</a>
    {items?.length ? <CheckOrder id={pub.id} items={items} /> : null}
    <p>Check the walk and opening times. Ask everyone again.</p>
    <div className="pubComparisonActions">
      <Button type="button" variant="secondary" onClick={async () => {
        try {
          if (!canAsk()) return;
          await navigator.clipboard.writeText(text);
          setManual(false);
          setStatus("New question copied.");
        } catch {
          setManual(true);
          setStatus("Select the question below to copy it.");
        }
      }}>Copy new question</Button>
      <a href={whatsappShareHref(text)} rel="noopener noreferrer" target="_blank"
        onClick={event => { if (!canAsk()) event.preventDefault(); }}>Ask on WhatsApp</a>
    </div>
    {status ? <p role="status">{status}</p> : null}
    {manual ? <textarea aria-label="New question" value={text} readOnly /> : null}
  </div>;
}

const answers = ["1 only", "2 only", "Either", "Neither"];

export default function PubReplyTally(question: Question) {
  const { venues } = question;
  const [replies, setReplies] = useState<number[]>([]);
  const counts: [number, number, number, number] = [0, 0, 0, 0];
  for (const index of replies) counts[index] = (counts[index] ?? 0) + 1;
  const summary = pubReplySummary(counts);
  const agreed = summary ? venues.filter((_, index) =>
    (index === 0 ? summary.first : summary.second) === summary.count) : [];
  return <details className="pubPairTally">
    <summary>Count replies from your chat</summary>
    <p>Tap once per reply. Only you see this. Changing the time clears it.</p>
    <div className="pubPairAnswers">
      {answers.map((answer, index) => (
        <Button key={answer} type="button" variant="secondary" onClick={() => setReplies(current => [...current, index])}>
          {answer}{counts[index] ? ` · ${counts[index]}` : ""}
        </Button>
      ))}
    </div>
    <div role="status" className="pubPairScores">
      {venues.map((pub, index) => <div key={pub.id}>
        <strong>{index + 1}. {label(pub, venues)}</strong>
        {summary ? <span>{index === 0 ? summary.first : summary.second} of {summary.count} can make it</span> : null}
      </div>)}
    </div>
    {agreed.length ? <CopyMeetup key={replies.length} venues={agreed} time={question.time} /> : null}
    {summary ? <div className="pubComparisonActions">
      <Button type="button" variant="ghost" onClick={() => setReplies(current => current.slice(0, -1))}>Undo last reply</Button>
      <Button type="button" variant="ghost" onClick={() => setReplies([])}>Clear tally</Button>
    </div> : null}
    {summary?.split ? <ThirdPub {...question} /> : null}
  </details>;
}
