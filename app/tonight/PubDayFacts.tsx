"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { MapPin } from "lucide-react";
import { cityForPoint } from "@/lib/cityBounds.mjs";
import { cityMapShareUrl } from "@/lib/cityMapHref";
import { cityIdFromVenueId } from "@/lib/cityVenueIds";
import { haversineKm } from "@/lib/haversine";
import { FROM_THE_PUB_LABEL, operatorServiceDay, type PubDayFact, type PubDayKind } from "@/lib/operatorFacts";
import { offerDayName } from "@/lib/operatorOffers";
import { outDateLabel } from "@/lib/out/days";
import type { OutDate } from "@/lib/out/types";
import { discardBody } from "@/lib/responseBody";
import { TONIGHT_NEAR_KM } from "@/lib/tonightDestination";
import type { TonightDestination } from "./useTonightDestinationIntent";

import "@/components/offers/offers.css";

const NONE: readonly PubDayFact[] = Object.freeze([]);

/**
 * Every pub's own event or deal for one day. `settled` is false while the read is out.
 * A read that fails shows none, and the next day or visit asks again.
 */
export function usePubDayFacts(day: string | null, kind: PubDayKind): { facts: readonly PubDayFact[]; settled: boolean } {
  const [read, setRead] = useState<{ key: string; facts: readonly PubDayFact[] } | null>(null);
  const key = day + ":" + kind;
  useEffect(() => {
    if (!day) return;
    const controller = new AbortController();
    const settle = (facts: readonly PubDayFact[]) => { if (!controller.signal.aborted) setRead({ key: day + ":" + kind, facts }); };
    void fetch("/api/operator-facts?day=" + encodeURIComponent(day) + "&kind=" + kind, { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) {
          discardBody(response);
          settle(NONE);
          return;
        }
        const body: { facts?: PubDayFact[] } = await response.json();
        settle(Array.isArray(body.facts) ? body.facts : NONE);
      })
      .catch(() => settle(NONE));
    return () => controller.abort();
  }, [day, kind]);
  if (!day) return { facts: NONE, settled: true };
  return read && read.key === key ? { facts: read.facts, settled: true } : { facts: NONE, settled: false };
}

/** In the chosen city, or within reach of the chosen spot. No destination takes every place. */
export function nearDestination(place: { lat: number; lng: number }, destination: TonightDestination | null): boolean {
  if (!destination) return true;
  if (typeof destination === "string") return cityForPoint(place.lat, place.lng) === destination;
  return haversineKm(destination.center, [place.lng, place.lat]) <= TONIGHT_NEAR_KM;
}

export default function PubDayFacts({ facts, date, now, picks = false }: {
  facts: readonly PubDayFact[];
  date: string;
  now: number;
  /** In the list of picks it reads as one more day group. In the offer finder it sits under the finder's own heading. */
  picks?: boolean;
}) {
  if (!facts.length) return null;
  return <section className={picks ? "vibesDayGroup" : undefined} aria-label={FROM_THE_PUB_LABEL} data-pub-day-facts>
    {picks ? <h3 className="vibesDayTitle">{FROM_THE_PUB_LABEL}</h3> : <h4>{FROM_THE_PUB_LABEL}</h4>}
    <ul className="pubOfferGrid">
      {facts.map(({ id, venueId, name, lat, lng, title, detail }) => <li className="pubOfferBlock" key={id}>
        <Link<string> href={{ pathname: cityMapShareUrl(cityIdFromVenueId(venueId)), query: { sel: venueId, at: lat + "," + lng } }} prefetch={false} className="pubOfferPub">
          <MapPin size={16} aria-hidden="true" />{name}
        </Link>
        <p className="pubOfferTime"><time dateTime={date}>{picks ? outDateLabel(date as OutDate, now) : offerDayName(date, now)}</time></p>
        <strong className="pubOfferTitle">{title}</strong>
        {detail && <p className="pubOfferTerms">{detail}</p>}
      </li>)}
    </ul>
  </section>;
}

/**
 * The events pubs dated for the chosen night, or the one that is on now, in the chosen place. `wanted` is false while a
 * filter hides them, and then nothing is read.
 */
export function usePubTonightEvents(now: number, destination: TonightDestination | null, wanted: boolean, chosen: string | null) {
  const day = chosen ?? operatorServiceDay(now);
  const { facts, settled } = usePubDayFacts(wanted ? day : null, "event");
  return { day, events: facts.filter((event) => nearDestination(event, destination)), settled };
}
