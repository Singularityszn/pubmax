import Link from "next/link";

import PriceBadge from "@/components/PriceBadge";
import GuinndexNote from "@/components/ui/guinndex-note";

import { HUNT_HERO_TITLE, type HuntPint } from "@/lib/cheapestHunt";

import { guinndexQuote } from "@/lib/guinndexQuote";
import { priceBand, priceBandAreaForVenue } from "@/lib/priceBand";
import { formatPrice } from "@/lib/venues";

// The first thing the front door shows (captain decisions 2 and 3, 1 Nov
// 2026): the cheapest pint found across the UK cities on our map, with the pub
// and price. It replaced the stock photograph of Tower Bridge.
//
// A SERVER COMPONENT, AND IT STAYS ONE. app/page.tsx renders it at prerender and
// hands the finished element to the client hero as a slot, so the card costs
// the landing no JavaScript at all (perf/route-budgets.json). Nothing here may
// take a hook or an event handler.
//
// NO JOKE IN SIGHT OF THE FIGURE (docs/VOICE.md, "Where the jokes live"). The
// heading sets the scope; the figure line says
// what the data says and nothing more. lib/cheapestHunt.ts decides the winner,
// so this file only prints it: an estimate can never reach it.

/** The figure stamp, wearing its band and no other colour (lib/priceBand.ts). */
export function HuntPrice({ pint }: { pint: Pick<HuntPint, "priceGbp" | "venueId"> }) {
  return (
    <PriceBadge variant="current" band={priceBand(pint.priceGbp, priceBandAreaForVenue(pint.venueId))}>
      {formatPrice(pint.priceGbp)}
    </PriceBadge>
  );
}

export default function LandingHuntCard({ pint }: { pint: HuntPint | null }) {
  // No pint that may win: no card, never an invented one.
  if (!pint) return null;
  return (
    <article className="lpHuntCard" aria-labelledby="lp-hunt-title" data-testid="landing-hunt-card">
      <h2 className="lpHuntTitle" id="lp-hunt-title">
        {HUNT_HERO_TITLE}
      </h2>
      <p className="lpHuntFigure" data-testid="landing-hunt-figure">
        <HuntPrice pint={pint} />
        <span className="lpHuntWhere">
          a pint at{" "}
          <Link<string> prefetch={false} href={pint.mapHref}>
            {pint.pubName}
          </Link>
          , {pint.placeName}
        </span>
      </p>
      <GuinndexNote quote={guinndexQuote(pint.publisher.url, pint.observedOn)} className="lpHuntSource" />
    </article>
  );
}
