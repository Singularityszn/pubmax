import type { Route } from "next";
import Link from "next/link";
import { ICON_SIZE } from "@/lib/iconScale";
import { Map as MapIcon } from "lucide-react";

import { MysteryGlanceLine } from "@/components/plan/PlanNightPresentation";
import { cityAwareMapPath } from "@/lib/cityMapHref";
import { cityIdFromVenueId } from "@/lib/cityVenueIds";
import { nightCrawlGlance } from "@/lib/nightCrawl";
import type { PlanStopDTO } from "@/lib/plan";
import "./nightGlance.css";

/** Where the group is and where it goes next. `at` is the pub they last checked in to, until they check in again. */
export function NightGlance({ at, hero, next, heroPosition, stopCount, visited, homeHref }: {
  at: PlanStopDTO | null;
  hero: PlanStopDTO | null;
  next: PlanStopDTO | null;
  heroPosition: number;
  stopCount: number;
  visited: readonly number[];
  /** Null for a saved copy, which has no signal, so nothing here may need it. */
  homeHref: string | null;
}) {
  const glance = nightCrawlGlance({
    atName: at?.venueName ?? null,
    currentName: hero?.venueName ?? null,
    nextName: next?.venueName ?? null,
    stopIndex: heroPosition,
    stopCount,
  });
  const now = { stop: at ?? hero, position: at ? heroPosition - 1 : heroPosition };
  const then = { stop: at ? hero : next, position: now.position + 1 };
  return <div className="nightCrawl__glance" aria-label="Tonight at a glance">
    <p className="nightCrawl__glanceNow"><MysteryGlanceLine venueId={now.stop?.venueId} position={now.position} alreadyVisited={Boolean(at) || visited.includes(now.position)}>{glance.currentLine}</MysteryGlanceLine></p>
    {glance.nextLine ? <p className="nightCrawl__glanceNext"><MysteryGlanceLine venueId={then.stop?.venueId} position={then.position} alreadyVisited={visited.includes(then.position)}>{glance.nextLine}</MysteryGlanceLine></p> : null}
    {at && homeHref ? <Link<string> className="nightGlance__log" prefetch={false} href={mapPath(at, `sel=${encodeURIComponent(at.venueId)}&log=1`)}>Log what you paid</Link> : null}
    {homeHref ? <a className="nightCrawl__glanceHome" href={homeHref} target="_blank" rel="noreferrer">
      {glance.homeLine}
    </a> : null}
  </div>;
}

function mapPath(stop: PlanStopDTO, query: string): Route {
  return cityAwareMapPath(cityIdFromVenueId(stop.venueId) ?? "london", query);
}

/** The map draws tonight's plan by itself, with the way back here. One pub is not a walk, so it opens that pub. */
export function NightWalkLink({ hero, stopCount }: { hero: PlanStopDTO; stopCount: number }) {
  return <Link<string> className="nightGlance__walk" prefetch={false} href={mapPath(hero, stopCount > 1 ? "" : `sel=${encodeURIComponent(hero.venueId)}`)}>
    <MapIcon size={ICON_SIZE.inline} aria-hidden="true" />
    <span>See the walk on the map{stopCount > 1 ? <small>Shows every stop tonight</small> : null}</span>
  </Link>;
}
