import { formatPence } from "@/lib/formatGbp";
import { formatObservedDate } from "@/lib/dataFreshnessFormat";
import Link from "next/link";
import PendingLink from "@/components/nav/PendingLink";

import PricedLandingRows from "@/components/drinks/PricedLandingRows";
import Screen from "@/components/ui/screen";
import type { DrinkBrandLanding } from "@/lib/drinkBrandLanding";
import {
  pricedLandingCountLabel,
  pricedLandingLogCta,
  pricedLandingMapArrivalRow,
  pricedLandingMapHref,
  type MapSelectableVenueIds,
  type PricedLandingBrandAreaLink,
} from "@/lib/pricedLanding";
import CheapestAnswerText from "@/components/seo/CheapestAnswerText";
import { cheapestAnswer } from "@/lib/answerFirst";

/** "The cheapest listed Guinness pint in London is £3.09 at J.J. Moon's, Brent (checked 9 November 2026)." */
export function drinkBrandAnswer(landing: DrinkBrandLanding) {
  const row = landing.rows[0];
  return cheapestAnswer(`${landing.brandLabel} pint in London`, {
    priceGbp: row.priceGbp,
    venueName: row.venueName,
    venueSuffix: row.borough ? `, ${row.borough}` : "",
    observedAt: row.observedAt,
  });
}

/** The questions the page answers in its copy, for its FAQPage block. */
export function drinkBrandFaq(landing: DrinkBrandLanding): { question: string; answer: string }[] {
  const drink = `${landing.brandLabel} pint`;
  const { sample } = landing;
  return [
    { question: `What is the cheapest ${drink} in London?`, answer: drinkBrandAnswer(landing).text },
    {
      question: `How many London pubs list a ${drink} price?`,
      answer: `${landing.totalPricedVenues} London pubs have a ${drink} price on PUBMAXX.`,
    },
    ...(sample
      ? [{
          question: `How much is a ${drink} in London?`,
          answer: `The middle price is ${formatPence(sample.medianPence)}, from the cheapest ${drink} at each of ${landing.totalPricedVenues} pubs.`,
        }]
      : []),
  ];
}

export default function DrinkBrandLandingContent({
  landing,
  mapSelectableVenueIds,
  areaPages = [],
}: {
  landing: DrinkBrandLanding;
  mapSelectableVenueIds: MapSelectableVenueIds;
  areaPages?: readonly PricedLandingBrandAreaLink[];
}) {
  const { sample } = landing;
  const start = sample?.oldest && formatObservedDate(new Date(sample.oldest));
  const end = sample?.newest && formatObservedDate(new Date(sample.newest));
  const answer = drinkBrandAnswer(landing);
  // `log=1` arms the composer for the RESOLVED venue, so the pub it names must
  // be one the map can open: the cheapest row inside the eager slim shard,
  // which is not always rank 1. With none, the link carries the brand alone and
  // the map offers its own picker rather than dropping a pub we named.
  const contributionRow = pricedLandingMapArrivalRow(
    landing.rows,
    mapSelectableVenueIds,
  );
  const mapHref = pricedLandingMapHref({ brandSlug: landing.slug });
  const contribution = pricedLandingLogCta({
    brandSlug: landing.slug,
    brandLabel: landing.brandLabel,
    venueId: contributionRow?.venueId,
    surface: "hero",
  });

  // docs/design/LAUNCH_SCREENS.md: the drink is the kicker, the map is the one
  // primary action, and the quiet way onward stays this landing's own
  // contribution door, because a governed price page exists to be corrected by
  // the people drinking there. The immediate answer (the lowest listed figure
  // and who published it) is the lede, so it sits above the actions.
  return (
    <div className="drinkBrandDirectory">
      <Screen
        as="section"
        className="drinkBrandDirectory__screen"
        kicker={landing.brandLabel}
        title={`Cheapest ${landing.brandLabel} pints in London`}
        titleId="drink-brand-heading"
        lede={
          <span className="drinkBrandDirectory__from">
            <CheapestAnswerText answer={answer} />
            {sample && sample.tiedLowest > 1 ? ` ${sample.tiedLowest} pubs list it at that price.` : null}
          </span>
        }
        primary={<PendingLink href={mapHref}>Open the map</PendingLink>}
        secondary={<Link<string> href={contribution.href}>{contribution.label}</Link>}
      >
        <p className="drinkBrandDirectory__summary">
          {landing.totalPricedVenues} pubs with {landing.brandLabel} pints.
          {sample && <> The median is <strong>{formatPence(sample.medianPence)}</strong> using the lowest price at each pub.</>}
          {start && end && (start === end
            ? <> Prices recorded on <time dateTime={sample?.oldest ?? undefined}>{start}</time>.</>
            : ` Prices recorded from ${start} to ${end}.`)}
        </p>

        <section
          className="drinkBrandDirectory__prices"
          aria-labelledby="drink-brand-price-heading"
        >
          <div className="drinkBrandDirectory__sectionHead">
            <h2 id="drink-brand-price-heading">The pubs</h2>
            <span className="drinkBrandDirectory__sectionCount">
              {pricedLandingCountLabel(landing.totalPricedVenues, landing.rows.length)}
            </span>
          </div>
          <PricedLandingRows rows={landing.rows} compareRows />
        </section>

        {areaPages.length > 0 ? (
          <nav
            className="drinkBrandDirectory__areas"
            aria-label={`${landing.brandLabel} in other areas`}
          >
            <h2>By area</h2>
            <ul>
              {areaPages.map((page) => (
                <li key={page.href}>
                  <Link<string> href={page.href}>{page.label}</Link>
                </li>
              ))}
            </ul>
          </nav>
        ) : null}
      </Screen>
    </div>
  );
}
