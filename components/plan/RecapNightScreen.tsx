"use client";

import Link from "next/link";
import { ICON_SIZE } from "@/lib/iconScale";
import { LockKeyhole, Map as MapIcon } from "lucide-react";

import PubmaxxNightSeal from "@/components/brand/PubmaxxNightSeal";
import VenueImage from "@/components/media/VenueImage";
import PriceBadge from "@/components/PriceBadge";
import RecapKeep from "@/components/plan/RecapKeep";
import { NightScreen } from "@/components/plan/nightScreen";
import { currencyForVenueId, formatMoneyPence } from "@/lib/formatGbp";
import { planCurrency } from "@/lib/planRouteView";
import { NO_PRICE_YET } from "@/lib/planStopDrinkPrice";
import type { KeptNight } from "@/lib/planKeptNight.server";
import type { PendingPlanRecap } from "@/lib/planRecap";
import type { RecapNight } from "@/lib/recapNight";
import { nightWhen } from "@/lib/repeatNight";

const FACES = 5;

function focusSummary(heading: HTMLHeadingElement | null) {
  if (heading && (document.activeElement === document.body || document.activeElement?.id === "main")) {
    heading.focus({ preventScroll: true });
  }
}

/** "Maya, Tom and 3 more". */
function mateNames(mates: RecapNight["mates"]): string {
  const names = mates.slice(0, FACES).map((mate) => mate.name);
  const more = mates.length - names.length;
  if (more > 0) return `${names.join(", ")} and ${more} more`;
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0] ?? "";
}

export default function RecapNightScreen({ title, night, blank, kept, onRetry }: {
  title: string; night: RecapNight; blank: PendingPlanRecap; kept: KeptNight | null; onRetry: () => void;
}) {
  const been = night.stops.filter((stop) => stop.visited);
  const currency = planCurrency(been);
  const missed = night.stops.filter((stop) => !stop.visited);
  const pictures = been.filter((stop) => stop.imageUrl).slice(0, 3);
  const pick = night.drink === "Pints" ? "Pint" : night.drink;
  const facts = [
    been.length ? `${been.length} ${been.length === 1 ? "pub" : "pubs"}` : null,
    night.distance ? `${night.distance} in a straight line` : null,
  ].filter(Boolean).join(" · ");

  return (
    <NightScreen
      titleRef={focusSummary}
      back={{ href: `/plan/${blank.planId}`, label: "Back to the plan" }}
      status={{ icon: LockKeyhole, label: "Only people on the plan" }}
      art={
        <div className="recapArt" data-pictures={pictures.length}>
          {pictures.map((stop) => (
            <VenueImage key={stop.venueId} sources={[{ url: stop.imageUrl!, provenance: "chain" }]} alt={stop.venueName}
              venueName={stop.venueName} fill fit="cover" credit="icon" sizes="(min-width: 900px) 200px, 33vw" className="recapArt__picture" />
          ))}
          <span className="recapArt__seal"><PubmaxxNightSeal variant="coral" size={92} /></span>
        </div>
      }
      lead={<span>{title} · {nightWhen(night.startTime)}</span>}
      title="Night summary"
      actions={
        <>
          <RecapKeep blank={blank} kept={kept} places={been.map((stop) => ({ id: stop.venueId, name: stop.venueName }))} onRetry={onRetry} />
          <Link className="nightAction" href="/map" prefetch={false}><MapIcon size={ICON_SIZE.inline} aria-hidden="true" />Back to the map</Link>
        </>
      }
    >
      {night.mates.length ? (
        <div className="recapNight__mates">
          <span className="recapNight__faces" aria-hidden="true">
            {night.mates.slice(0, FACES).map((mate, index) => <span key={index}>{Array.from(mate.name)[0]?.toUpperCase()}</span>)}
          </span>
          <span className="recapNight__words"><span>On the plan</span><strong>{mateNames(night.mates)}</strong></span>
        </div>
      ) : null}
      {facts ? <p className="nightScreen__soft">{facts}</p> : null}
      {been.length ? (
        <>
          <ol className="recapNight__stops" aria-label="Pubs you checked in to">
            {been.map((stop) => (
              <li key={stop.venueId}>
                <span className="recapNight__words"><strong>{stop.venueName}</strong><span>{pick}</span></span>
                {stop.pickPence === null
                  ? <span className="nightScreen__soft">{NO_PRICE_YET}</span>
                  : <PriceBadge size="compact">{formatMoneyPence(stop.pickPence, currencyForVenueId(stop.venueId))}</PriceBadge>}
              </li>
            ))}
          </ol>
          <div className="recapNight__bill">
            <span className="recapNight__words"><strong>One drink at each</strong><span>Prices now, not what you paid.</span></span>
            {night.picksPence === null || !currency ? null : <strong className="recapNight__sum">{formatMoneyPence(night.picksPence, currency)}</strong>}
          </div>
        </>
      ) : null}
      {been.length ? null : <p className="nightScreen__soft">Nobody checked in to a pub.</p>}
      {missed.length ? (
        <p className="nightScreen__soft">No check-in: {missed.map((stop) => stop.venueName).join(", ")}</p>
      ) : null}
    </NightScreen>
  );
}
