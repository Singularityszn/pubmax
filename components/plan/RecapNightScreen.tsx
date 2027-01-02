"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ICON_SIZE } from "@/lib/iconScale";
import { LockKeyhole, Map as MapIcon } from "lucide-react";

import PubmaxxNightSeal from "@/components/brand/PubmaxxNightSeal";
import AlbumImage from "@/components/memories/AlbumImage";
import { readNightAlbum } from "@/components/memories/readNightAlbum";
import { albumPeople, type AlbumPhoto } from "@/lib/nightAlbum";
import PriceBadge from "@/components/PriceBadge";
import RecapKeep from "@/components/plan/RecapKeep";
import { NightScreen } from "@/components/plan/nightScreen";
import { currencyForVenueId, formatMoneyPence } from "@/lib/formatGbp";
import { planCurrency } from "@/lib/planRouteView";
import { NO_PRICE_YET } from "@/lib/planStopDrinkPrice";
import type { KeptNight } from "@/lib/planKeptNight.server";
import type { PendingPlanRecap } from "@/lib/planRecap";
import type { RecapNight } from "@/lib/recapNight";
import { nightCalendarDay, nightWhen } from "@/lib/repeatNight";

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

function NightPicture({ storyId, startTime, kept }: { storyId: string | null; startTime: string; kept: KeptNight | null }) {
  const [loaded, setLoaded] = useState<{ source: KeptNight; photos: AlbumPhoto[] } | null>(null);
  const photos = loaded?.source === kept ? loaded.photos : [];
  const { day, month } = nightCalendarDay(startTime);
  useEffect(() => {
    if (!storyId || !kept) return;
    const controller = new AbortController();
    const { signal } = controller;
    void readNightAlbum(storyId, signal).then(workspace => {
      if (signal.aborted) return;
      const shared = albumPeople(workspace).flatMap(person => person.photos).filter(photo => photo.shown && photo.url);
      setLoaded({ source: kept, photos: shared.slice(0, 3) });
    }).catch(() => undefined);
    return () => controller.abort();
  }, [storyId, kept]);
  return (
    <div className="recapArt" data-pictures={photos.length}>
      {photos.map(photo => (
        <AlbumImage eager key={photo.id} photo={photo} className="recapArt__picture" sizes="(min-width: 900px) 520px, 90vw"
          onUnavailable={() => setLoaded(current => current?.source === kept
            ? { ...current, photos: current.photos.filter(item => item.id !== photo.id) }
            : current)} />
      ))}
      {!photos.length ? <span className="recapArt__date" aria-hidden="true">{day} {month}</span> : null}
      <span className="recapArt__seal"><PubmaxxNightSeal variant="coral" size={84} /></span>
    </div>
  );
}

export default function RecapNightScreen({ title, night, blank, kept, onRetry }: {
  title: string; night: RecapNight; blank: PendingPlanRecap; kept: KeptNight | null; onRetry: () => void;
}) {
  const been = night.stops.filter((stop) => stop.visited);
  const currency = planCurrency(been);
  const here = night.mates.filter(mate => mate.here);
  const own = kept?.albums?.length ? null : kept?.storyId ?? null;
  const [cover, setCover] = useState({ own, storyId: own, version: 0 });
  if (cover.own !== own) setCover({ own, storyId: own, version: cover.version + 1 });
  const pick = night.drink === "Pints" ? "Pint" : night.drink;
  const facts = [
    been.length ? `${been.length} ${been.length === 1 ? "pub" : "pubs"}` : null,
    night.distance ? `${night.distance} in a straight line` : null,
  ].filter(Boolean).join(" · ");

  return (
    <NightScreen
      titleRef={focusSummary}
      back={{ href: `/plan/${blank.planId}`, label: "Back to the plan" }}
      status={{ icon: LockKeyhole, label: "Private recap" }}
      art={<NightPicture key={cover.version} storyId={cover.storyId} startTime={night.startTime} kept={kept} />}
      lead={<span>{nightWhen(night.startTime)}</span>}
      title={title}
      actions={
        <>
          <RecapKeep blank={blank} kept={kept} places={been.map((stop) => ({ id: stop.venueId, name: stop.venueName }))} onRetry={onRetry}
            onAlbumChange={storyId => setCover(old => ({ ...old, storyId, version: old.version + 1 }))} />
          <Link className="nightAction" href="/map" prefetch={false}><MapIcon size={ICON_SIZE.inline} aria-hidden="true" />Back to the map</Link>
        </>
      }
    >
      {here.length ? (
        <div className="recapNight__mates">
          <span className="recapNight__faces" aria-hidden="true">
            {here.slice(0, FACES).map((mate, index) => <span key={index}>{Array.from(mate.name.replace(/^@/, ""))[0]?.toUpperCase()}</span>)}
          </span>
          <span className="recapNight__words"><span>Checked in</span><strong>{mateNames(here)}</strong></span>
        </div>
      ) : null}
      {been.length ? (
        <details className="recapNight__route">
          <summary>{facts}</summary>
          <ol className="recapNight__stops" aria-label="Pubs with a check-in">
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
        </details>
      ) : <p className="nightScreen__soft">No pub check-ins this time.</p>}
    </NightScreen>
  );
}
