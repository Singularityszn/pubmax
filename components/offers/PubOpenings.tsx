"use client";

import Link from "next/link";
import { usePubOpenings } from "./usePubOpenings";
import { formatGbp } from "@/lib/formatGbp";
import { offerDayName } from "@/lib/operatorOffers";
import type { PubOpening } from "@/lib/pubOpenings";
import { venueMapUrl } from "@/lib/venueMapUrl";
import "./offers.css";

const reportedAt = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit" });

export default function PubOpenings({ date, time, space, seats, matches }: {
  date: string; time: string; space: string; seats: number | null; matches: (slot: PubOpening) => boolean;
}) {
  const read = usePubOpenings(date);
  if (!read) return <p role="status">Checking with the pubs…</p>;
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
