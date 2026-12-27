"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { MapPin } from "lucide-react";
import { cityMapShareUrl } from "@/lib/cityMapHref";
import { cityIdFromVenueId } from "@/lib/cityVenueIds";
import { FROM_THE_PUB_LABEL, type PubDayDeal } from "@/lib/operatorFacts";
import { offerDayName } from "@/lib/operatorOffers";
import { discardBody } from "@/lib/responseBody";

const NONE: readonly PubDayDeal[] = Object.freeze([]);

/** Every pub's own deal for one day. A read that fails shows none, and the next day or visit asks again. */
export function usePubDayDeals(day: string | null): readonly PubDayDeal[] {
  const [read, setRead] = useState<{ day: string; deals: PubDayDeal[] } | null>(null);
  useEffect(() => {
    if (!day) return;
    const controller = new AbortController();
    void fetch("/api/operator-facts?day=" + encodeURIComponent(day), { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) {
          discardBody(response);
          return;
        }
        const body: { deals?: PubDayDeal[] } = await response.json();
        setRead({ day, deals: Array.isArray(body.deals) ? body.deals : [] });
      })
      .catch(() => {});
    return () => controller.abort();
  }, [day]);
  return read && read.day === day ? read.deals : NONE;
}

export default function PubDayDeals({ deals, date, now }: { deals: readonly PubDayDeal[]; date: string; now: number }) {
  if (!deals.length) return null;
  return <section aria-label="Deals from the pub" data-pub-day-deals>
    <h4>{FROM_THE_PUB_LABEL}</h4>
    <ul className="pubOfferGrid">
      {deals.map(({ id, venueId, name, lat, lng, title, terms }) => <li className="pubOfferBlock" key={id}>
        <Link<string> href={{ pathname: cityMapShareUrl(cityIdFromVenueId(venueId)), query: { sel: venueId, at: lat + "," + lng } }} prefetch={false} className="pubOfferPub">
          <MapPin size={16} aria-hidden="true" />{name}
        </Link>
        <p className="pubOfferTime"><time dateTime={date}>{offerDayName(date, now)}</time></p>
        <strong className="pubOfferTitle">{title}</strong>
        {terms && <p className="pubOfferTerms">{terms}</p>}
      </li>)}
    </ul>
  </section>;
}
