import type { Route } from "next";
import Link from "next/link";

import PriceBadge from "@/components/PriceBadge";
import CheapestAnswerText from "@/components/seo/CheapestAnswerText";
import Screen from "@/components/ui/screen";
import { cheapestAnswer } from "@/lib/answerFirst";
import type { DrinkCategoryLanding } from "@/lib/drinkCategoryLanding";
import { formatPence } from "@/lib/formatGbp";
import { pricedLandingCountLabel } from "@/lib/pricedLanding";
import { formatPrice } from "@/lib/venues";

/** "The cheapest listed glass of wine in London is £3.25 at The Crown, Camden (House white, 125ml, checked 15 December 2026)." */
export function drinkCategoryAnswer(landing: DrinkCategoryLanding) {
  const row = landing.rows[0];
  return cheapestAnswer(`${landing.page.serving} in London`, {
    priceGbp: row.priceGbp,
    venueName: row.venueName,
    venueSuffix: row.borough ? `, ${row.borough}` : "",
    drink: row.pintName,
    observedAt: row.observedAt,
  });
}

export function drinkCategoryTitle(landing: DrinkCategoryLanding): string {
  return `Cheapest ${landing.page.plural} in London`;
}

/** The questions the page answers in its copy, for its FAQPage block. */
export function drinkCategoryFaq(landing: DrinkCategoryLanding): { question: string; answer: string }[] {
  const { serving } = landing.page;
  return [
    { question: `Where is the cheapest ${serving} in London?`, answer: drinkCategoryAnswer(landing).text },
    {
      question: `How many London pubs list a price for a ${serving}?`,
      answer: `${landing.totalPricedVenues} London pubs have a listed price for a ${serving} on PUBMAXX.`,
    },
    ...(landing.medianPence === null
      ? []
      : [{
          question: `How much is a ${serving} in a London pub?`,
          answer: `The middle price is ${formatPence(landing.medianPence)}, from the cheapest listed ${serving} at each of ${landing.totalPricedVenues} pubs. Servings differ, so each price names its own.`,
        }]),
  ];
}

export default function DrinkCategoryLandingContent({
  landing,
  otherPages,
}: {
  landing: DrinkCategoryLanding;
  otherPages: ReadonlyArray<{ href: Route; label: string }>;
}) {
  const answer = drinkCategoryAnswer(landing);
  return (
    <div className="drinkBrandDirectory">
      <Screen
        as="section"
        className="drinkBrandDirectory__screen"
        kicker={landing.page.label}
        title={drinkCategoryTitle(landing)}
        titleId="drink-brand-heading"
        lede={
          <span className="drinkBrandDirectory__from">
            <CheapestAnswerText answer={answer} />
            {landing.tiedLowest > 1 ? ` ${landing.tiedLowest} pubs list one at that price.` : null}
          </span>
        }
        primary={<Link<string> prefetch={false} href="/map">Open the map</Link>}
      >
        <p className="drinkBrandDirectory__summary">
          {landing.totalPricedVenues} pubs with a listed {landing.page.serving}. Each pub counts once, at the cheapest serving its menu names.
          {landing.medianPence !== null && <> The median is <strong>{formatPence(landing.medianPence)}</strong>.</>}
        </p>

        <section className="drinkBrandDirectory__prices" aria-labelledby="drink-brand-price-heading">
          <div className="drinkBrandDirectory__sectionHead">
            <h2 id="drink-brand-price-heading">The pubs</h2>
            <span className="drinkBrandDirectory__sectionCount">
              {pricedLandingCountLabel(landing.totalPricedVenues, landing.rows.length)}
            </span>
          </div>
          <ol className="drinkBrandDirectory__list" role="list">
            {landing.rows.map((row) => (
              <li className="drinkBrandDirectory__row" key={row.venueId}>
                <span className="drinkBrandDirectory__rank" aria-hidden="true">{row.rank}</span>
                <div className="drinkBrandDirectory__details">
                  <Link
                    className="drinkBrandDirectory__venue"
                    prefetch={false}
                    href={`/pubs/${encodeURIComponent(row.venueId)}#ledger`}
                    aria-label={row.branchAddress ? `${row.venueName}, ${row.branchAddress}` : undefined}
                  >
                    {row.venueName}
                  </Link>
                  <span className="drinkBrandDirectory__borough">
                    {row.branchAddress ? <><span>{row.branchAddress}</span><br /></> : null}
                    {row.borough}
                  </span>
                  <span className="drinkBrandDirectory__pint">{row.pintName}</span>
                </div>
                <PriceBadge variant="current" className="drinkBrandDirectory__price">
                  {formatPrice(row.priceGbp)}
                </PriceBadge>
              </li>
            ))}
          </ol>
        </section>

        <nav className="drinkBrandDirectory__areas" aria-label="Other drinks in London">
          <h2>Other drinks</h2>
          <ul>
            {otherPages.map((page) => (
              <li key={page.href}><Link<string> prefetch={false} href={page.href}>{page.label}</Link></li>
            ))}
          </ul>
        </nav>
      </Screen>
    </div>
  );
}
