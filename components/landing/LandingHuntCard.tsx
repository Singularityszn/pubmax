import Link from "next/link";

import PriceBadge from "@/components/PriceBadge";

import { HUNT_HERO_TITLE, type HuntPint } from "@/lib/cheapestHunt";

import { priceBand, priceBandAreaForVenue } from "@/lib/priceBand";
import { formatPrice } from "@/lib/venues";

/** The figure stamp, wearing its band and no other colour (lib/priceBand.ts). */
function HuntPrice({ pint }: { pint: Pick<HuntPint, "priceGbp" | "venueId"> }) {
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
    </article>
  );
}
