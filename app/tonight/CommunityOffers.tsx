"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cityMapShareUrl } from "@/lib/cityMapHref";
import { cityIdFromVenueId } from "@/lib/cityVenueIds";
import { drinkMeasureName } from "@/lib/drinkMeasure";
import { currencyForVenueId, formatMoney } from "@/lib/formatGbp";
import { localSlots, type LocalOffer } from "@/lib/localOffers";
import { isNightAreaSlug } from "@/lib/nightAreaSlugs";
import { trackOffer } from "@/lib/offerAnalytics";
import { useOfferList } from "@/components/offers/useOfferList";
import { OfferTime } from "@/components/offers/OfferWindow";
import { discardBody } from "@/lib/responseBody";
import type { TonightDestination } from "./useTonightDestinationIntent";

type ResponseData = { offers: LocalOffer[]; partial: boolean };

function scopeFor(area: string, destination: TonightDestination | null) {
  if (area === "all") return null;
  if (area !== "near") return ["area", area] as const;
  if (typeof destination === "string") return ["city", destination] as const;
  if (destination?.kind === "area" && isNightAreaSlug(destination.slug)) return ["to", destination.slug] as const;
  return null;
}

const reportDate = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short" });

function CommunityResults({ query, date, time, now, city, listed }: {
  query: string; date: string; time: string; now: number; city: boolean; listed: boolean;
}) {
  const [data, setData] = useState<ResponseData | null | undefined>(undefined);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current: AbortController | null = null;
    async function refresh() {
      current?.abort();
      const controller = new AbortController();
      current = controller;
      const timer = window.setTimeout(() => controller.abort(), 10_000);
      try {
        const response = await fetch("/api/vibes/offers?" + query, { signal: controller.signal, cache: "no-store" });
        if (!response.ok) {
          discardBody(response);
          throw new Error("Unavailable");
        }
        const result: ResponseData = await response.json();
        if (current === controller) setData(result);
      } catch {
        if (current === controller) setData(null);
      } finally {
        window.clearTimeout(timer);
      }
    }
    function resume() {
      if (document.visibilityState === "visible") void refresh();
    }
    void refresh();
    document.addEventListener("visibilitychange", resume);
    const interval = window.setInterval(resume, 300_000);
    return () => {
      current?.abort();
      current = null;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [query, attempt]);

  const communityList = useOfferList("community", true);
  if (data === undefined) return <p role="status">Checking community deals…</p>;
  if (!data) return <p role="status">Couldn’t check community deals. <Button type="button" variant="secondary"
    onClick={() => { setData(undefined); setAttempt((value) => value + 1); }}>Retry</Button></p>;
  const slots = data.offers.flatMap((offer) => localSlots(offer, date, time, now))
    .sort((a, b) => a.startsAt - b.startsAt || a.endsAt - b.endsAt
      || currencyForVenueId(a.report.venueId).localeCompare(currencyForVenueId(b.report.venueId))
      || a.report.priceGbp - b.report.priceGbp);

  return <>
    {data.partial && <p className="pubOfferNote">Showing matches from the 100 latest reports.</p>}
    {!slots.length && !listed && !data.partial && <p role="status">No matching deals. Try another day, time or area.</p>}
    {slots.length > 0 && <section aria-label="Community deals">
      <h4>{city ? "Community deals" : "Community deals within 3 km"}</h4>
      <ul ref={communityList} className="pubOfferGrid">
        {slots.map((slot) => {
          const { report, date: day } = slot;
          const { venueId, name, lat, lng, priceGbp, drink, measure, measureLabel, conditions, reportedAt } = report;
          const query = { sel: venueId, at: lat + "," + lng };
          return <li className="pubOfferBlock" key={JSON.stringify([report, day])}>
            <Link<string> onClick={() => trackOffer("community", "map")} href={{ pathname: cityMapShareUrl(cityIdFromVenueId(venueId)), query }} prefetch={false} className="pubOfferPub">
              <MapPin size={16} aria-hidden="true" />{name}
            </Link>
            <OfferTime slot={slot} now={now} />
            <strong className="pubOfferTitle">{formatMoney(priceGbp, currencyForVenueId(venueId))} · {drink} · {drinkMeasureName(measure, measureLabel)}</strong>
            {conditions && <p className="pubOfferTerms">{conditions}</p>}
            <p className="pubOfferNote">Reported {reportDate.format(new Date(reportedAt))} · Check with the pub</p>
          </li>;
        })}
      </ul>
    </section>}
  </>;
}

export default function CommunityOffers({ area, destination, ...visit }: {
  area: string; destination: TonightDestination | null; date: string; time: string; now: number; listed: boolean;
}) {
  const scope = scopeFor(area, destination);
  if (!scope) return <p className="pubOfferNote">
    {area === "near" && !visit.listed ? "No listed deals nearby. " : ""}Choose a named area to include community deals.
  </p>;
  const query = new URLSearchParams({ day: visit.date, [scope[0]]: scope[1] }).toString();
  return <CommunityResults key={query} query={query} city={scope[0] === "city"} {...visit} />;
}
