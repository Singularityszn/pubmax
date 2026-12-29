"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { MapPin } from "lucide-react";
import { Chip } from "@/components/ui/chip";
import { DayDeal, OfferWindow, useOfferMinute } from "@/components/offers/OfferWindow";
import { Button } from "@/components/ui/button";
import type { PintShareOutcome } from "@/lib/pintShareAction";
import { PRODUCTION_SITE_ORIGIN } from "@/lib/siteUrlConfig.mjs";
import { cityAwareMapPath } from "@/lib/cityMapHref";
import { cityIdFromVenueId } from "@/lib/cityVenueIds";
import { CITIES } from "@/lib/cities";
import { haversineKm } from "@/lib/haversine";
import { trackOffer } from "@/lib/offerAnalytics";
import { useOfferList } from "@/components/offers/useOfferList";
import { matchesOfferFilter, OFFER_FILTERS } from "@/lib/offerFacts";
import { publishedOffers } from "@/lib/publishedOffers";
import { dayDealKey, dayDealsForVisit, offerDays, offerDayName, offerSlotKey, slotsForVisit, type OfferSlot, type PubOffer } from "@/lib/operatorOffers";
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

type Deal = OfferSlot | ReturnType<typeof dayDealsForVisit>[number];
const offerDateLabel = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "Europe/London" });

function OfferCard({ deal, children }: { deal: Deal; children: ReactNode }) {
  const [status, setStatus] = useState<PintShareOutcome | "sharing" | null>(null);
  const { pub, title, terms } = deal;
  const timed = "startsAt" in deal;
  const offer = timed ? offerSlotKey(deal) : dayDealKey(deal);
  const path = cityAwareMapPath(cityIdFromVenueId(pub.venueId), new URLSearchParams({
    sel: pub.venueId, at: pub.lat + "," + pub.lng, offer,
  }));

  async function share() {
    setStatus("sharing");
    try {
      const { shareLinkOrCopy } = await import("@/lib/pintShareAction");
      const date = offerDateLabel.format(new Date(deal.date));
      const when = timed ? date + " from " + deal.start + " to " + deal.end : date + " · Check times with the pub";
      setStatus(await shareLinkOrCopy({
        path, title, text: [pub.name + " · " + pub.area, title, when, terms].join("\n"), surface: "tonight",
      }, { origin: PRODUCTION_SITE_ORIGIN }));
    } catch {
      setStatus("failed");
    }
  }

  return <li className="pubOfferBlock">
    <Link<string> onClick={() => trackOffer(timed ? "timed" : "weekly", "map")} href={path} prefetch={false} className="pubOfferPub">
      <MapPin size={16} aria-hidden="true" />{pub.name} · {pub.area}
    </Link>
    {children}
    <div className="pubOfferActions">
      <Button type="button" variant="ghost" disabled={status === "sharing"} onClick={share}
        aria-label={`Share offer at ${pub.name}: ${title}`}>Share offer</Button>
      {status === "copied" && <span role="status">Offer and link copied.</span>}
      {status === "failed" && <span role="alert">Copy this link instead<br />{PRODUCTION_SITE_ORIGIN + path}</span>}
    </div>
  </li>;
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

  const nextDay = !invalid && !opening && filter && !listed
    ? days.find(day => day > date && pubs.some(pub =>
        (!time && dayDealsForVisit(pub, day, now).some(deal => matchesOfferFilter(deal, filter)))
        || slotsForVisit(pub, day, time, now).some(slot => matchesOfferFilter(slot, filter))))
    : undefined;

  const timedList = useOfferList("timed", windows.length > 0);
  const weeklyList = useOfferList("weekly", weekly.length > 0);

  return <section className="pubOffers" aria-labelledby="pub-offers-title">
    <h3 id="pub-offers-title">Happy hours and deals</h3>
    <div className="pubOfferShortcuts" role="group" aria-label="Drink deals">
      {(["freeDrink", "twoForOne", "pintDeal"] as const).map(key => (
        <Chip key={key} aria-pressed={filter === key} onClick={() => choose("offerFilter", filter === key ? "" : key)}>
          {OFFER_FILTERS[key]}
        </Chip>
      ))}
    </div>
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
    {filter === "freeDrink" && !invalid ?
      <p className="pubOfferNote">These drinks come with conditions. Check what you need to buy or do before you go.</p>
    : opening && !invalid ? <PubOpenings space={filter} date={date} time={time} seats={null}
      matches={slot => area === "all" || (area === "near" ? near(slot, destination) : slot.area === area)} /> :
    <p className="pubOfferNote">{filter ? "These terms apply to the listed offer. Check availability with the pub." : "Check holiday hours before you go."}</p>}
    {invalid ? <p role="status">This selection is no longer available. Choose a new {invalidFilter ? "filter" : invalidArea ? "area" : invalidDay ? "day" : "time"}.</p>
      : opening ? null : nextDay ? <div className="pubOfferActions">
          <span role="status">No matching deals on this day.</span>
          <Button type="button" variant="secondary" onClick={() => choose("offerDay", nextDay)}>
            Show deals for {offerDayName(nextDay, now).replace("Tomorrow", "tomorrow")}
          </Button>
        </div>
      : filter && !listed ? <p role="status">No published offer confirms this choice. Try a different day or filter.</p>
      : area === "all" && !listed ? <p role="status">No listed happy hours match. Try another day, time or area.</p> : null}
    <PubDayFacts facts={dayDeals} date={date} now={now} />
    <ul ref={timedList} className="pubOfferGrid">
      {windows.map(slot => <OfferCard key={slot.pub.venueId + offerSlotKey(slot)} deal={slot}>
        <OfferWindow inFinder slot={slot} now={now} />
      </OfferCard>)}
    </ul>
    {!invalid && !filter && <CommunityOffers area={area} destination={destination} date={date} time={time} now={now}
      listed={listed} />}
    {weekly.length ? <>
      <h4>Offers without confirmed hours</h4>
      <ul ref={weeklyList} className="pubOfferGrid">
        {weekly.map(deal => <OfferCard key={deal.pub.venueId + dayDealKey(deal)} deal={deal}>
          <DayDeal inFinder deal={deal} now={now} />
        </OfferCard>)}
      </ul>
    </> : null}
  </section>;
}
