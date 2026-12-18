"use client";

import Link from "next/link";
import { useState } from "react";
import { MapPin } from "lucide-react";
import { DayDeal, OfferWindow, useOfferMinute } from "@/components/offers/OfferWindow";
import { cityMapShareUrl } from "@/lib/cityMapHref";
import { cityIdFromVenueId } from "@/lib/cityVenueIds";
import { CITIES } from "@/lib/cities";
import { haversineKm } from "@/lib/haversine";
import { publishedOffers } from "@/lib/publishedOffers";
import { dayDealsForVisit, offerDays, offerDayName, slotsForVisit, type PubOffer } from "@/lib/operatorOffers";
import { TONIGHT_NEAR_KM } from "@/lib/tonightDestination";
import type { TonightDestination } from "./useTonightDestinationIntent";

const areas = [...new Set(publishedOffers.map((pub) => pub.area))].sort();
const byTime = Array.from({ length: 48 }, (_, half) =>
  String(Math.floor(half / 2)).padStart(2, "0") + (half % 2 ? ":30" : ":00"));

function near(pub: PubOffer, destination: TonightDestination | null) {
  if (!destination) return true;
  if (typeof destination === "string") return pub.town === CITIES[destination].displayName;
  return haversineKm(destination.center, [pub.lng, pub.lat]) <= TONIGHT_NEAR_KM;
}

function OfferMapLink({ pub, offer }: { pub: PubOffer; offer: number | string }) {
  const query = { sel: pub.venueId, at: pub.lat + "," + pub.lng, offer };
  return <Link<string> href={{ pathname: cityMapShareUrl(cityIdFromVenueId(pub.venueId)), query }} prefetch={false} className="pubOfferPub">
    <MapPin size={16} aria-hidden="true" />{pub.name} · {pub.area}
  </Link>;
}

export default function OfferFinder({ now: base, destination }: { now: number; destination: TonightDestination | null }) {
  const now = useOfferMinute(base);
  const days = offerDays(now);
  const [area, setArea] = useState(destination ? "near" : "");
  const [day, setDay] = useState("");
  const [time, setTime] = useState("");
  const date = days.includes(day) ? day : days[0]!;
  const pubs = publishedOffers.filter((pub) => area === "near" ? near(pub, destination) : !area || pub.area === area);
  const weekly = time ? [] : pubs.flatMap((pub) => dayDealsForVisit(pub, date, now));
  const windows = pubs.flatMap((pub) => slotsForVisit(pub, date, time, now))
    .sort((a, b) => a.startsAt - b.startsAt || a.endsAt - b.endsAt || a.pub.name.localeCompare(b.pub.name));

  return <section className="pubOffers" aria-labelledby="pub-offers-title">
    <h3 id="pub-offers-title">Happy hours and deals</h3>
    <div className="pubOfferFilters">
      <label>Area<select value={area} onChange={(event) => setArea(event.target.value)}>
        {destination && <option value="near">{typeof destination === "string" ? CITIES[destination].displayName : "Within 3 km"}</option>}
        <option value="">All areas</option>
        {areas.map((name) => <option key={name}>{name}</option>)}
      </select></label>
      <label>Day<select value={date} onChange={(event) => setDay(event.target.value)}>
        {days.map((key) => <option key={key} value={key}>{offerDayName(key, now)}</option>)}
      </select></label>
      <label>UK time<select value={time} onChange={(event) => setTime(event.target.value)}>
        <option value="">Any time</option>
        {byTime.map((value) => <option key={value}>{value}</option>)}
      </select></label>
    </div>
    <p className="pubOfferNote">Check holiday hours before you go.</p>
    {!windows.length && !weekly.length ? <p role="status">No listed happy hours match. Try another day, time or area.</p> : null}
    <ul className="pubOfferGrid">
      {windows.map((slot) => {
        const pub = slot.pub;
        return <li className="pubOfferBlock" key={pub.venueId + slot.startsAt}>
          <OfferMapLink pub={pub} offer={slot.startsAt} />
          <OfferWindow slot={slot} now={now} />
        </li>;
      })}
    </ul>
    {weekly.length ? <>
      <h4>Offers without confirmed hours</h4>
      <ul className="pubOfferGrid">
        {weekly.map((deal) => <li className="pubOfferBlock" key={deal.pub.venueId + deal.title}>
          <OfferMapLink pub={deal.pub} offer={deal.date} />
          <DayDeal deal={deal} now={now} />
        </li>)}
      </ul>
    </> : null}
  </section>;
}
