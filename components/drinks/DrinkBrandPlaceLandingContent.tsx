import type { Route } from "next";
import Link from "next/link";
import PendingLink from "@/components/nav/PendingLink";

import AreaPintAnswer from "@/components/drinks/AreaPintAnswer";
import CheapestAnswerText from "@/components/seo/CheapestAnswerText";
import type { CheapestAnswer } from "@/lib/answerFirst";
import PricedLandingRows from "@/components/drinks/PricedLandingRows";
import StreetRoundComparison from "@/components/drinks/StreetRoundComparison";
import Screen from "@/components/ui/screen";
import { drinkBrandPlaceTitle, type DrinkBrandPlaceLanding } from "@/lib/drinkBrandPlaceLanding";
import { streetRoundPath, type StreetRound } from "@/lib/streetRound.server";
import {
  pricedLandingAreaMapCta,
  pricedLandingCountLabel,
  pricedLandingLogCta,
  pricedLandingMapArrivalRow,
  type MapSelectableVenueIds,
  type PricedLandingRow,
} from "@/lib/pricedLanding";

/** One beer in one borough or near one station: the answer, then every ranked pub. */
export default function DrinkBrandPlaceLandingContent({
  landing,
  mapSelectableVenueIds,
  round,
  overall,
}: {
  landing: DrinkBrandPlaceLanding;
  mapSelectableVenueIds: MapSelectableVenueIds;
  round: StreetRound | null;
  overall: { answer: CheapestAnswer; stale: boolean } | null;
}) {
  const slug = encodeURIComponent(landing.placeSlug);
  const placeHref = (landing.kind === "borough" ? `/borough/${slug}` : `/stations/${slug}`) as Route;
  const selectableVenueId = (row: PricedLandingRow): string | undefined =>
    pricedLandingMapArrivalRow([row], mapSelectableVenueIds)?.venueId;
  const arrival = pricedLandingAreaMapCta({
    brandSlug: landing.brandSlug,
    brandLabel: landing.brandLabel,
    row: landing.rows[0],
    selectable: mapSelectableVenueIds,
  });

  return (
    <Screen
      kicker={
        <>
          <Link<string> prefetch={false} href={placeHref}>{landing.areaName}</Link> ·{" "}
          <Link prefetch={false} href={`/drink/${encodeURIComponent(landing.brandSlug)}`}>{landing.brandLabel}</Link>
        </>
      }
      title={drinkBrandPlaceTitle(landing)}
      answer={<>
        <AreaPintAnswer landing={landing} />
        {landing.kind === "station" && <p className="drinkBrandDirectory__summary">
          {overall && <>
            <CheapestAnswerText answer={overall.answer} />
            {overall.stale ? " Check this older price at the bar." : null}{" "}
          </>}
          <Link<string> prefetch={false} href={placeHref}>Compare all pints</Link>
        </p>}
      </>}
      primary={<PendingLink href={arrival.href}>{arrival.label}</PendingLink>}
    >
      {round && <StreetRoundComparison key={round.street} round={round} path={streetRoundPath(landing)} />}
      <section className="drinkBrandDirectory__prices" aria-labelledby="drink-brand-place-price-heading">
        <div className="drinkBrandDirectory__sectionHead">
          <h2 id="drink-brand-place-price-heading">The pubs</h2>
          <span className="drinkBrandDirectory__sectionCount">
            {pricedLandingCountLabel(landing.totalPricedVenues, landing.rows.length)}
          </span>
        </div>
        <PricedLandingRows
          rows={landing.rows}
          rowAction={(row) =>
            pricedLandingLogCta({
              brandSlug: landing.brandSlug,
              brandLabel: landing.brandLabel,
              venueId: selectableVenueId(row),
            })
          }
        />
      </section>
    </Screen>
  );
}
