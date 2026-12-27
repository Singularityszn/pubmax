"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { MapPin } from "lucide-react";
import { DayDeal, OfferWindow, useOfferMinute } from "@/components/offers/OfferWindow";
import { cityMapShareUrl } from "@/lib/cityMapHref";
import { cityIdFromVenueId } from "@/lib/cityVenueIds";
import { CITIES } from "@/lib/cities";
import { haversineKm } from "@/lib/haversine";
import { trackOffer } from "@/lib/offerAnalytics";
import { useOfferList } from "@/components/offers/useOfferList";
import { matchesOfferFilter, OFFER_FILTERS } from "@/lib/offerFacts";
import { publishedOffers } from "@/lib/publishedOffers";
import { dayDealKey, dayDealsForVisit, offerDays, offerDayName, offerSlotKey, slotsForVisit, type PubOffer } from "@/lib/operatorOffers";
import { TONIGHT_NEAR_KM } from "@/lib/tonightDestination";
import PubOpenings from "@/components/offers/PubOpenings";
import CommunityOffers from "./CommunityOffers";
import PubDayFacts, { nearDestination, usePubDayFacts } from "./PubDayFacts";
import type { TonightDestination } from "./useTonightDestinationIntent";

const areas = [...new Set(publishedOffers.map((pub) => pub.area))].sort();
const byTime = Array.from({ length: 48 }, (_, half) =>
  String(Math.floor(half / 2)).padStart(2, "0") + (half % 2 ? ":30" : ":00"));

function near(pub: Pick<PubOffer, "lat" | "lng" | "town">, destination: TonightDestination | null) {
  if (!destination) return true;
  if (typeof destination === "string") return pub.town === CITIES[destination].displayName;
  return haversineKm(destination.center, [pub.lng, pub.lat]) <= TONIGHT_NEAR_KM;
}

/** A pub that has no listed area is placed by where it is: its city, or within reach of the chosen spot or area. */
function placedIn(place: { lat: number; lng: number }, area: string, destination: TonightDestination | null) {
  if (area === "all") return true;
  if (area === "near") return Boolean(destination) && nearDestination(place, destination);
  return publishedOffers.some((pub) => pub.area === area && haversineKm([pub.lng, pub.lat], [place.lng, place.lat]) <= TONIGHT_NEAR_KM);
}

function OfferMapLink({ pub, offer, type }: { type: "timed" | "weekly"; pub: PubOffer; offer: number | string }) {
  const query = { sel: pub.venueId, at: pub.lat + "," + pub.lng, offer };
  return <Link<string> onClick={() => trackOffer(type, "map")} href={{ pathname: cityMapShareUrl(cityIdFromVenueId(pub.venueId)), query }} prefetch={false} className="pubOfferPub">
    <MapPin size={16} aria-hidden="true" />{pub.name} · {pub.area}
  </Link>;
}

function selectionState(filter: string, area: string, date: string, time: string, days: string[], destination: TonightDestination | null) {
  const opening = filter === "room" || filter === "table";
  const invalidFilter = Boolean(filter) && !opening && !Object.hasOwn(OFFER_FILTERS, filter);
  const invalidArea = area === "near" ? !destination : area !== "all" && !areas.includes(area);
  const invalidDay = !days.includes(date);
  const invalidTime = time !== "" && !byTime.includes(time);
  const invalid = invalidFilter || invalidArea || invalidDay || invalidTime;

  return { opening, invalidFilter, invalidArea, invalidDay, invalidTime, invalid };
}

export default function OfferFinder({ now: base, destination }: { now: number; destination: TonightDestination | null }) {
  const now = useOfferMinute(base);
  const days = offerDays(now);
  const search = useSearchParams();
  const area = search.get("offerArea") ?? (destination ? "near" : "all");
  const date = search.get("offerDay") ?? days[0]!;
  const time = search.get("offerTime") ?? "";
  const filter = search.get("offerFilter") ?? "";
  const { opening, invalidFilter, invalidArea, invalidDay, invalidTime, invalid } =
    selectionState(filter, area, date, time, days, destination);

  function choose(field: "offerArea" | "offerDay" | "offerTime" | "offerFilter", value: string) {
    const url = new URL(window.location.href);
    url.searchParams.set("view", "offers");
    if (!url.searchParams.has("offerDay")) url.searchParams.set("offerDay", date);
    if (!url.searchParams.has("offerArea")) url.searchParams.set("offerArea", area);
    if (value) url.searchParams.set(field, value);
    else url.searchParams.delete(field);
    window.history.replaceState(null, "", url.pathname + url.search + "#pub-offers-title");
  }

  const pubs = invalid || opening ? [] : publishedOffers.filter((pub) =>
    area === "near" ? near(pub, destination) : area === "all" || pub.area === area);
  const weekly = time ? [] : pubs.flatMap((pub) => dayDealsForVisit(pub, date, now)).filter((deal) => matchesOfferFilter(deal, filter));
  const windows = pubs.flatMap((pub) => slotsForVisit(pub, date, time, now))
    .filter((slot) => matchesOfferFilter(slot, filter))
    .sort((a, b) => a.startsAt - b.startsAt || a.endsAt - b.endsAt || a.pub.name.localeCompare(b.pub.name));

  const dayDeals = usePubDayFacts(invalid || time || filter ? null : date, "offer").facts.filter((deal) => placedIn(deal, area, destination));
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
      <label>Show<select value={filter} onChange={(event) => choose("offerFilter", event.target.value)}>
        {invalidFilter && <option value={filter} disabled>Choose a filter</option>}
        <option value="">All deals</option>
        <option value="table">Table openings</option>
        <option value="room">Private rooms</option>
        {Object.entries(OFFER_FILTERS).map(([value, name]) => <option value={value} key={value}>{name}</option>)}
      </select></label>
    </div>
    {opening && !invalid ? <PubOpenings space={filter} date={date} time={time} seats={null}
      matches={slot => area === "all" || (area === "near" ? near(slot, destination) : slot.area === area)} /> :
    <p className="pubOfferNote">{filter ? "These terms apply to the listed offer. Check availability with the pub." : "Check holiday hours before you go."}</p>}
    {invalid ? <p role="status">This selection is no longer available. Choose a new {invalidFilter ? "filter" : invalidArea ? "area" : invalidDay ? "day" : "time"}.</p>
      : opening ? null : filter && !listed ? <p role="status">No published offer confirms this choice. Try a different day or filter.</p>
      : area === "all" && !listed ? <p role="status">No listed happy hours match. Try another day, time or area.</p> : null}
    <PubDayFacts facts={dayDeals} date={date} now={now} />
    <ul ref={timedList} className="pubOfferGrid">
      {windows.map((slot) => {
        const pub = slot.pub;
        return <li className="pubOfferBlock" key={pub.venueId + offerSlotKey(slot)}>
          <OfferMapLink type="timed" pub={pub} offer={offerSlotKey(slot)} />
          <OfferWindow inFinder slot={slot} now={now} />
        </li>;
      })}
    </ul>
    {!invalid && !filter && <CommunityOffers area={area} destination={destination} date={date} time={time} now={now}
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
