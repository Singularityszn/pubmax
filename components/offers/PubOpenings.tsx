"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { formatGbp } from "@/lib/formatGbp";
import { offerDayName } from "@/lib/operatorOffers";
import type { PubOpening } from "@/lib/pubOpenings";
import { venueMapUrl } from "@/lib/venueMapUrl";
import "./offers.css";

const reportedAt = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit" });

export default function PubOpenings({ date, time, space, seats, matches }: {
  date: string; time: string; space: string; seats: number | null; matches: (slot: PubOpening) => boolean;
}) {
  const [read, setRead] = useState<{ day: string; slots: PubOpening[] | null; now: number }>();
  useEffect(() => {
    let controller: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      controller?.abort();
      clearTimeout(timer);
      const current = controller = new AbortController();
      let slots: PubOpening[] | null = null;
      try {
        const response = await fetch(`/api/operator-facts?openings=${date}`, { signal: current.signal, cache: "no-store" });
        const data = await response.json();
        if (response.ok && data.status === "ready" && Array.isArray(data.slots)) slots = data.slots;
      } catch { /* A failed check cannot confirm an opening. */ }
      if (current.signal.aborted) return;
      const now = Date.now();
      const fresh = slots?.filter(slot => slot.expiresAt > now) ?? null;
      setRead({ day: date, slots: fresh, now });
      timer = setTimeout(refresh, 60_000);
    }
    const resume = () => {
      if (!document.hidden) { setRead(undefined); void refresh(); }
    };
    void refresh();
    document.addEventListener("visibilitychange", resume);
    return () => { controller?.abort(); clearTimeout(timer); document.removeEventListener("visibilitychange", resume); };
  }, [date]);
  useEffect(() => {
    if (!read?.slots?.length) return;
    const expiry = Math.min(...read.slots.map(slot => slot.expiresAt));
    const timer = setTimeout(() => {
      const now = Date.now();
      setRead(previous => previous && { ...previous, now, slots: previous.slots?.filter(slot => slot.expiresAt > now) ?? null });
    }, Math.max(0, expiry - Date.now()));
    return () => clearTimeout(timer);
  }, [read]);
  if (read?.day !== date) return <p role="status">Checking with the pubs…</p>;
  if (!read.slots) return <p role="status">I couldn’t check availability just now. Please contact the pub.</p>;
  const slots = read.slots.filter(slot => slot.space === space && (!time || slot.time === time)
    && (!seats || (space === "room" ? slot.seats >= seats : slot.seats === seats)) && matches(slot));
  const day = offerDayName(date, read.now);
  return <section className="pubOffers" aria-label="Availability from the pubs">
    <h3>From the pub · {day}{time && ` at ${time}`}{seats ? ` · ${seats} guests` : ""}</h3>
    {!slots.length ? <p className="pubOfferNote" role="status">No matching {space === "room" ? "room" : "table"} confirmed by a pub in the last 30 minutes.</p> :
      <ul className="pubOfferGrid">{slots.map(slot => <li className="pubOfferBlock" key={slot.venueId + slot.time + slot.seats}>
        <Link<string> prefetch={false} className="pubOfferPub" href={venueMapUrl(slot.venueId)}>{slot.name} · {slot.area}</Link>
        <strong>{slot.space === "room" ? "Private room for up to" : "Table for"} {slot.seats} at {slot.time}</strong>
        {slot.fee !== null && <p className="pubOfferTerms">Room hire {formatGbp(slot.fee / 100)}</p>}
        <p className="pubOfferTerms">Reported at {reportedAt.format(slot.submitted)} UK time. Confirm directly with the pub. No booking has been made.</p>
        {slot.href && <div className="pubOfferActions"><a href={slot.href} target="_blank" rel="noreferrer">{slot.direct ? "Check booking page" : "Pub website"}</a></div>}
      </li>)}</ul>}
  </section>;
}
