"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { MapPin } from "lucide-react";
import { DayDeal, OfferWindow, useOfferMinute } from "@/components/offers/OfferWindow";
import { cityMapShareUrl } from "@/lib/cityMapHref";
import { cityIdFromVenueId } from "@/lib/cityVenueIds";
import { CITIES } from "@/lib/cities";
import { cityForPoint } from "@/lib/cityBounds.mjs";
import { haversineKm } from "@/lib/haversine";
import { trackOffer } from "@/lib/offerAnalytics";
import { useOfferList } from "@/components/offers/useOfferList";
import { publishedOffers } from "@/lib/publishedOffers";
import { dayDealKey, dayDealsForVisit, offerDays, offerDayName, offerSlotKey, slotsForVisit, type PubOffer } from "@/lib/operatorOffers";
import { TONIGHT_NEAR_KM } from "@/lib/tonightDestination";
import CommunityOffers from "./CommunityOffers";
import PubDayDeals, { usePubDayDeals } from "./PubDayDeals";
import type { TonightDestination } from "./useTonightDestinationIntent";

const areas = [...new Set(publishedOffers.map((pub) => pub.area))].sort();
const byTime = Array.from({ length: 48 }, (_, half) =>
  String(Math.floor(half / 2)).padStart(2, "0") + (half % 2 ? ":30" : ":00"));

function near(pub: PubOffer, destination: TonightDestination | null) {
  if (!destination) return true;
  if (typeof destination === "string") return pub.town === CITIES[destination].displayName;
  return haversineKm(destination.center, [pub.lng, pub.lat]) <= TONIGHT_NEAR_KM;
}

/** A pub that has no listed area is placed by where it is: its city, or within reach of the chosen spot or area. */
function placedIn(place: { lat: number; lng: number }, area: string, destination: TonightDestination | null) {
  if (area === "all") return true;
  if (typeof destination === "string" && area === "near") return cityForPoint(place.lat, place.lng) === destination;
  const centres = area !== "near" ? publishedOffers.filter((pub) => pub.area === area).map((pub) => [pub.lng, pub.lat] as [number, number])
    : destination && typeof destination !== "string" ? [destination.center] : [];
  return centres.some((centre) => haversineKm(centre, [place.lng, place.lat]) <= TONIGHT_NEAR_KM);
}

function OfferMapLink({ pub, offer, type }: { type: "timed" | "weekly"; pub: PubOffer; offer: number | string }) {
  const query = { sel: pub.venueId, at: pub.lat + "," + pub.lng, offer };
  return <Link<string> onClick={() => trackOffer(type, "map")} href={{ pathname: cityMapShareUrl(cityIdFromVenueId(pub.venueId)), query }} prefetch={false} className="pubOfferPub">
    <MapPin size={16} aria-hidden="true" />{pub.name} · {pub.area}
  </Link>;
}

export default function OfferFinder({ now: base, destination }: { now: number; destination: TonightDestination | null }) {
  const now = useOfferMinute(base);
  const days = offerDays(now);
  const search = useSearchParams();
  const area = search.get("offerArea") ?? (destination ? "near" : "all");
  const date = search.get("offerDay") ?? days[0]!;
  const time = search.get("offerTime") ?? "";
  const invalidArea = area === "near" ? !destination : area !== "all" && !areas.includes(area);
  const invalidDay = !days.includes(date);
  const invalidTime = time !== "" && !byTime.includes(time);
  const invalid = invalidArea || invalidDay || invalidTime;

  function choose(field: "offerArea" | "offerDay" | "offerTime", value: string) {
    const url = new URL(window.location.href);
    url.searchParams.set("view", "offers");
    url.searchParams.set("offerDay", date);
    url.searchParams.set("offerArea", area);
    if (value) url.searchParams.set(field, value);
    else url.searchParams.delete(field);
    window.history.replaceState(null, "", url.pathname + url.search + "#pub-offers-title");
  }

  const pubs = invalid ? [] : publishedOffers.filter((pub) =>
    area === "near" ? near(pub, destination) : area === "all" || pub.area === area);
  const weekly = time ? [] : pubs.flatMap((pub) => dayDealsForVisit(pub, date, now));
  const windows = pubs.flatMap((pub) => slotsForVisit(pub, date, time, now))
    .sort((a, b) => a.startsAt - b.startsAt || a.endsAt - b.endsAt || a.pub.name.localeCompare(b.pub.name));

  const dayDeals = usePubDayDeals(invalid || time ? null : date).filter((deal) => placedIn(deal, area, destination));
  const listed = windows.length + weekly.length + dayDeals.length > 0;

  const timedList = useOfferList("timed", windows.length > 0);
  const weeklyList = useOfferList("weekly", weekly.length > 0);

  return <section className="pubOffers" aria-labelledby="pub-offers-title">
    <h3 id="pub-offers-title">Happy hours and deals</h3>
    <div className="pubOfferFilters">
      <label>Area<select value={area} onChange={(event) => choose("offerArea", event.target.value)}>
        {invalidArea && <option value={area} disabled>Choose area</option>}
        {destination && <option value="near">{typeof destination === "string" ? CITIES[destination].displayName : "Within 3 km"}</option>}
        <option value="all">All areas</option>
        {areas.map((name) => <option key={name}>{name}</option>)}
      </select></label>
      <label>Day<select value={date} onChange={(event) => choose("offerDay", event.target.value)}>
        {invalidDay && <option value={date} disabled>Choose day</option>}
        {days.map((key) => <option key={key} value={key}>{offerDayName(key, now)}</option>)}
      </select></label>
      <label>UK time<select value={time} onChange={(event) => choose("offerTime", event.target.value)}>
        {invalidTime && <option value={time} disabled>Choose time</option>}
        <option value="">Any time</option>
        {byTime.map((value) => <option key={value}>{value}</option>)}
      </select></label>
    </div>
    <p className="pubOfferNote">Check holiday hours before you go.</p>
    {invalid ? <p role="status">This selection is no longer available. Choose a new {invalidArea ? "area" : invalidDay ? "day" : "time"}.</p>
      : area === "all" && !listed ? <p role="status">No listed happy hours match. Try another day, time or area.</p> : null}
    <PubDayDeals deals={dayDeals} date={date} now={now} />
    <ul ref={timedList} className="pubOfferGrid">
      {windows.map((slot) => {
        const pub = slot.pub;
        return <li className="pubOfferBlock" key={pub.venueId + offerSlotKey(slot)}>
          <OfferMapLink type="timed" pub={pub} offer={offerSlotKey(slot)} />
          <OfferWindow inFinder slot={slot} now={now} />
        </li>;
      })}
    </ul>
    {!invalid && <CommunityOffers area={area} destination={destination} date={date} time={time} now={now}
      listed={listed} />}
    {weekly.length ? <>
      <h4>Offers without confirmed hours</h4>
      <ul ref={weeklyList} className="pubOfferGrid">
        {weekly.map((deal) => <li className="pubOfferBlock" key={deal.pub.venueId + deal.title}>
          <OfferMapLink type="weekly" pub={deal.pub} offer={dayDealKey(deal)} />
          <DayDeal inFinder deal={deal} now={now} />
        </li>)}
      </ul>
    </> : null}
  </section>;
}
