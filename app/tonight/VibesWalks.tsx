import Link from "next/link";
import { useId } from "react";
import { useSearchParams } from "next/navigation";
import type { Route } from "next";
import { ICON_SIZE } from "@/lib/iconScale";
import { ChevronRight, Route as RouteIcon, UsersRound } from "lucide-react";
import { displayDrinkName } from "@/components/listing/displayCase";
import VenueImage from "@/components/media/VenueImage";
import StartPlanLink from "@/components/plan/StartPlanLink";
import { PintPriceBadge } from "@/components/PriceBadge";
import { Button } from "@/components/ui/button";
import { ChipChoice } from "@/components/ui/chip";
import { formatGbp } from "@/lib/formatGbp";
import type { VibesWalk } from "@/lib/vibesWalks";
import { WALK_POSTER } from "./walkPoster";
import "./vibesWalks.css";

function walkLine({ stops, walkMinutes }: VibesWalk): string {
  const total = formatGbp(stops.reduce((sum, stop) => sum + stop.priceGbp, 0));
  if (stops.length === 1) return `1 pub · ${total} a pint`;
  return [`${stops.length} pubs`, walkMinutes === null ? null : `${walkMinutes} min walk`, `${total} for ${stops.length} pints`].filter(Boolean).join(" · ");
}

function Photo({ url, name, poster = false }: { url: string | null; name: string; poster?: boolean }) {
  return <VenueImage sources={[{ url, provenance: "chain" }]} alt={poster ? name : ""} credit="icon" fill frame="cover" fit="cover"
    sizes={poster ? WALK_POSTER.sizes : "56px"} maxWidth={poster ? WALK_POSTER.maxWidth : 384} unavailableFallback={<span />} />;
}

function Walk({ walk, primary, early }: { walk: VibesWalk; primary: boolean; early: boolean }) {
  const first = walk.stops[0];
  if (!first) return null;
  const plan = (lead: boolean, pick?: string) => <Button asChild size="large" shape="pill" variant={lead ? "primary" : "secondary"} className={pick} data-primary-action={lead ? "" : undefined}>
    <StartPlanLink stops={walk.stops}><RouteIcon size={ICON_SIZE.inline} aria-hidden="true" /> Make this my plan</StartPlanLink>
  </Button>;
  return <div className="vibesWalk">
    <div className="vibesWalkPoster">
      <Photo url={first.imageUrl} name={first.name} poster />
      <div className="vibesWalkWords">
        <p className="vibesWalkArea">{walk.area}</p>
        <h3>{walk.name}</h3>
        <p>{walkLine(walk)}</p>
      </div>
    </div>
    <div>
      <ol className="vibesWalkStops">{walk.stops.map((stop, index) => <li key={stop.id}>
        <Link<string> href={`/pubs/${encodeURIComponent(stop.id)}` as Route} prefetch={false}>
          <span className="vibesWalkNumber" aria-hidden="true">{index + 1}</span>
          <span className="vibesWalkThumb"><Photo url={stop.imageUrl} name={stop.name} /></span>
          <span className="vibesWalkPub"><strong>{stop.name}</strong>{stop.drink ? <span>{displayDrinkName(stop.drink)}</span> : null}</span>
          <PintPriceBadge priceGbp={stop.priceGbp} venueId={stop.id} />
          <ChevronRight size={ICON_SIZE.inline} aria-hidden="true" />
        </Link>
      </li>)}</ol>
      <div className="vibesWalkActions">
        {/* Before the session answers, the page holds both links and the stylesheet shows the one this person will keep.
            Each link has its own slot, so the one that stays is the same node: focus and a press in flight survive. */}
        {early || primary ? plan(true, early ? "vibesWalkLead" : undefined) : null}
        {early || !primary ? plan(false, early ? "vibesWalkHeld" : undefined) : null}
        <Button asChild variant="ghost"><Link href="/social" prefetch={false}><UsersRound size={ICON_SIZE.inline} aria-hidden="true" /> What are my mates up to?</Link></Button>
      </div>
    </div>
  </div>;
}

/** Every walk is in the first HTML. The browser's own radio group picks the one shown, before and after React starts. */
export default function VibesWalks({ walks, primary, early }: { walks: VibesWalk[]; primary: boolean; early: boolean }) {
  const group = useId();
  const search = useSearchParams();
  const options = walks.filter((walk) => walk.stops.length > 0);
  const current = options.find(option => option.id === search?.get("walk")) ?? options[0];
  if (!current) return null;
  function choose(id: string) {
    const url = new URL(window.location.href);
    if (id === options[0]?.id) url.searchParams.delete("walk");
    else url.searchParams.set("walk", id);
    window.history.pushState(null, "", url.pathname + url.search + url.hash);
  }
  return <div className="vibesWalks">
    <div className="vibesWalkTabs" role="radiogroup" aria-label="Pick a night">
      {options.map(option => (
        <ChipChoice key={option.id} variant="category" name={group} value={option.id}
          checked={current.id === option.id} onChange={() => choose(option.id)}>
          {option.tab}
        </ChipChoice>
      ))}
    </div>
    {options.map((walk) => <Walk key={walk.id} walk={walk} primary={primary} early={early} />)}
  </div>;
}
