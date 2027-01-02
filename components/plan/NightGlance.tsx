import type { Route } from "next";
import Link from "next/link";
import { useState } from "react";
import { ArrowUpRight, Clock, House, Map as MapIcon, Navigation, PlusCircle, Utensils } from "lucide-react";

import { MysteryGlanceLine, MysteryStopTitle, PlanStopLink } from "@/components/plan/PlanNightPresentation";
import { useNightStops } from "@/components/plan/useNightStops";
import { NightSheet } from "@/components/plan/nightScreen";
import { usePlanCover } from "@/components/plan/usePlanCover";
import { cityAwareMapPath } from "@/lib/cityMapHref";
import { cityIdFromVenueId } from "@/lib/cityVenueIds";
import { buildGetHomeHandoffLinks } from "@/lib/getHomeHandoff";
import { ICON_SIZE } from "@/lib/iconScale";
import { lateFoodNearMapUrl } from "@/lib/lateFoodMap";
import type { PlanStopDTO } from "@/lib/plan";
import { venueDirectionsUrl } from "@/lib/venueJourney";
import { venueMapUrl, venuePriceContributionUrl } from "@/lib/venueMapUrl";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";
import "./nightGlance.css";

function mapPath(stop: PlanStopDTO, query: string): Route {
  return cityAwareMapPath(cityIdFromVenueId(stop.venueId) ?? "london", query);
}

export function NightStopTitle({ stop, visited }: { stop: PlanStopDTO; visited: readonly number[] }) {
  const status = useNightStops(visited);
  if (status(stop) === "waiting") return <>Stop {stop.position + 1}</>;
  return <MysteryStopTitle venueId={stop.venueId} name={stop.venueName} position={stop.position} alreadyVisited={visited.includes(stop.position)} />;
}

function useOpenPub(stop: PlanStopDTO | null, visited: readonly number[]) {
  const status = useNightStops(visited);
  return stop && status(stop) === "open" && !isVerifiedClosedVenue(stop.venueId) ? stop : null;
}

function usePubPoint(stop: PlanStopDTO | null, visited: readonly number[]) {
  const pub = useOpenPub(stop, visited);
  const cover = usePlanCover(pub?.venueId ?? null);
  return { pub, point: cover?.point, loading: pub && cover === undefined };
}

export function NightDirections({ to, visited }: { to: PlanStopDTO; visited: readonly number[] }) {
  const { pub, point } = usePubPoint(to, visited);
  if (!pub) return null;
  return point ? <a className="nightGlance__directions" href={venueDirectionsUrl(point, null, { mode: "walking" })}
    target="_blank" rel="noreferrer" aria-label={`Directions to ${pub.venueName}`}>
    <Navigation size={ICON_SIZE.control} aria-hidden="true" /> Directions
  </a> : <Link<string> className="nightGlance__directions" prefetch={false} href={venueMapUrl(pub.venueId)}>
    <MapIcon size={ICON_SIZE.control} aria-hidden="true" /> Show on map
  </Link>;
}

export function NightGlance({ meeting, checkedIn, here, hero, next, visited, onDelay }: {
  meeting: PlanStopDTO | null;
  checkedIn: boolean;
  /** This person is at the meeting pub, so the directions sit with the next pub. */
  here: boolean;
  hero: PlanStopDTO;
  next: PlanStopDTO | null;
  visited: readonly number[];
  onDelay?: () => void;
}) {
  const status = useNightStops(visited);
  const pub = useOpenPub(meeting, visited);
  if (!pub) return null;
  return <div className="nightCrawl__glance">
    {pub.position !== hero.position ? <>
      <p className="nightCrawl__eyebrow">{checkedIn ? "Last check-in" : "Meet here"}</p>
      <h2 className="nightCrawl__meeting"><PlanStopLink venueId={pub.venueId} name={pub.venueName} /></h2>
    </> : null}
    {pub.position === hero.position && next && status(next) !== "waiting" ? (
      <p className="nightGlance__then">
        <MysteryGlanceLine venueId={next.venueId} position={next.position} alreadyVisited={visited.includes(next.position)}>
          Next · {next.venueName}
        </MysteryGlanceLine>
      </p>
    ) : null}
    {here ? null : <NightDirections to={pub} visited={visited} />}
    <div className="nightGlance__options">
      {onDelay ? <button type="button" onClick={onDelay}><Clock size={ICON_SIZE.inline} aria-hidden="true" /> Running late?</button> : null}
      <Link<string> prefetch={false} href={lateFoodNearMapUrl(pub.venueId)}><Utensils size={ICON_SIZE.inline} aria-hidden="true" /> Food nearby</Link>
    </div>
  </div>;
}

/** `from` answers at the tap, and the way home stays there while it is open. Before the first check-in the maps app uses where the person is. */
export function NightHome({ from, visited }: { from: () => PlanStopDTO | null; visited: readonly number[] }) {
  const [sheet, setSheet] = useState<{ from: PlanStopDTO | null } | null>(null);
  const { pub, point, loading } = usePubPoint(sheet?.from ?? null, sheet?.from ? [...visited, sheet.from.position] : visited);
  const links = pub && point ? buildGetHomeHandoffLinks({
    name: pub.venueName, latitude: point.lat, longitude: point.lng, addressLine: "",
  }) : [];
  return <>
    <button type="button" className="nightCrawl__escape" aria-haspopup="dialog" onClick={() => setSheet({ from: from() })}>
      <House size={ICON_SIZE.control} aria-hidden="true" /> Get home
    </button>
    {sheet ? <NightSheet title="Get home" onClose={() => setSheet(null)}>
      {loading ? <p role="status">Checking the pub…</p> : links.length ? <>
        <p>From {pub?.venueName}</p>
        {links.map(link => <a key={link.kind} className="nightAction" href={link.href} target="_blank" rel="noreferrer">
          {link.label} <ArrowUpRight size={ICON_SIZE.inline} aria-hidden="true" />
        </a>)}
      </> : <a className="nightAction" href="https://www.google.com/maps/dir/" target="_blank" rel="noreferrer">Plan a journey</a>}
    </NightSheet> : null}
  </>;
}

export function NightWalkLink({ hero, stopCount, at }: { hero: PlanStopDTO; stopCount: number; at: PlanStopDTO | null }) {
  return <div className="nightGlance__tools">
    <Link<string> className="nightGlance__walk" prefetch={false} href={stopCount > 1 ? mapPath(hero, "") : venueMapUrl(hero.venueId)}>
      <MapIcon size={ICON_SIZE.inline} aria-hidden="true" />
      <span>{stopCount > 1 ? "See the walk on the map" : "See pub on map"}</span>
    </Link>
    {at && !isVerifiedClosedVenue(at.venueId) ? <Link<string> className="nightGlance__walk" prefetch={false} href={venuePriceContributionUrl(at.venueId)}>
      <PlusCircle size={ICON_SIZE.inline} aria-hidden="true" />Log a price
    </Link> : null}
  </div>;
}
