import Link from "next/link";
import { useState } from "react";
import type { Route } from "next";
import { ChevronRight, Route as RouteIcon, UsersRound } from "lucide-react";
import { displayDrinkName } from "@/components/listing/displayCase";
import VenueImage from "@/components/media/VenueImage";
import StartPlanLink from "@/components/plan/StartPlanLink";
import { PintPriceBadge } from "@/components/PriceBadge";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { formatGbp } from "@/lib/formatGbp";
import type { VibesWalk } from "@/lib/vibesWalks";
import "./vibesWalks.css";

function walkLine({ stops, walkMinutes }: VibesWalk): string {
  const total = formatGbp(stops.reduce((sum, stop) => sum + stop.priceGbp, 0));
  if (stops.length === 1) return `1 pub · ${total} a pint`;
  return [`${stops.length} pubs`, walkMinutes === null ? null : `${walkMinutes} min walk`, `${total} for ${stops.length} pints`].filter(Boolean).join(" · ");
}

function Photo({ url, name, poster = false }: { url: string | null; name: string; poster?: boolean }) {
  return <VenueImage sources={[{ url, provenance: "chain" }]} alt={poster ? name : ""} credit="icon" fill frame="cover" fit="cover"
    sizes={poster ? "(max-width: 767px) 100vw, 540px" : "56px"} maxWidth={poster ? undefined : 384} unavailableFallback={<span />} />;
}

export default function VibesWalks({ walks, primary }: { walks: VibesWalk[]; primary: boolean }) {
  const [selected, setSelected] = useState(walks[0]?.id);
  const walk = walks.find((option) => option.id === selected) ?? walks[0];
  const first = walk?.stops[0];
  if (!walk || !first) return null;
  return <div className="vibesWalks">
    <div className="vibesWalkTabs" role="group" aria-label="Pick a night">
      {walks.map((option) => <Chip key={option.id} variant="category" aria-pressed={option.id === walk.id} onClick={() => setSelected(option.id)}>{option.tab}</Chip>)}
    </div>
    <div className="vibesWalk">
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
            <ChevronRight size={18} aria-hidden="true" />
          </Link>
        </li>)}</ol>
        <div className="vibesWalkActions">
          <Button asChild size="large" shape="pill" variant={primary ? "primary" : "secondary"} data-primary-action={primary ? "" : undefined}>
            <StartPlanLink stops={walk.stops}><RouteIcon size={18} aria-hidden="true" /> Make this my plan</StartPlanLink>
          </Button>
          <Button asChild variant="ghost"><Link href="/social" prefetch={false}><UsersRound size={18} aria-hidden="true" /> What are my mates up to?</Link></Button>
        </div>
      </div>
    </div>
  </div>;
}
