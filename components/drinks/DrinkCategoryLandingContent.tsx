import type { Route } from "next";
import Link from "next/link";
import PendingLink from "@/components/nav/PendingLink";

import PricedLandingRows from "@/components/drinks/PricedLandingRows";
import CheapestAnswerText from "@/components/seo/CheapestAnswerText";
import Screen from "@/components/ui/screen";
import { cheapestAnswer } from "@/lib/answerFirst";
import type { DrinkCategoryLanding } from "@/lib/drinkCategoryLanding";
import { formatPence } from "@/lib/formatGbp";
import { pricedLandingCountLabel } from "@/lib/pricedLanding";

/** "The cheapest listed glass of wine in London is £3.25 at The Crown, Camden (House white, 125ml, checked 15 December 2026)." */
const placeName = (landing: DrinkCategoryLanding) => landing.place?.name ?? "London";

export function drinkCategoryAnswer(landing: DrinkCategoryLanding) {
  const row = landing.rows[0];
  return cheapestAnswer(`${landing.page.serving} in ${placeName(landing)}`, {
    priceGbp: row.priceGbp,
    venueName: row.venueName,
    venueSuffix: row.borough && !landing.place ? `, ${row.borough}` : "",
    drink: row.pintName,
    observedAt: row.observedAt,
  });
}

export function drinkCategoryTitle(landing: DrinkCategoryLanding): string {
  return `Cheapest ${landing.page.serving} in ${placeName(landing)}`;
}

/** The questions the page answers in its copy, for its FAQPage block. */
export function drinkCategoryFaq(landing: DrinkCategoryLanding): { question: string; answer: string }[] {
  const { serving, article, named } = landing.page;
  const place = placeName(landing);
  return [
    { question: `Where is the cheapest ${serving} in ${place}?`, answer: drinkCategoryAnswer(landing).text },
    {
      question: `How many ${place} pubs list a price for ${article} ${serving}?`,
      answer: `${landing.totalPricedVenues} ${place} pubs have a price for ${article} ${serving} on PUBMAXX.`,
    },
    ...(landing.medianPence === null
      ? []
      : [{
          question: `How much is ${article} ${serving} in a ${place} pub?`,
          answer: `The middle price is ${formatPence(landing.medianPence)}, from the cheapest ${serving} at each of ${landing.totalPricedVenues} pubs.${named ? "" : " Glass sizes differ, so each price names its own."}`,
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
        kicker={landing.place ? `${landing.page.label} in ${landing.place.name}` : landing.page.label}
        title={drinkCategoryTitle(landing)}
        titleId="drink-brand-heading"
        lede={
          <span className="drinkBrandDirectory__from">
            <CheapestAnswerText answer={answer} />
            {landing.tiedLowest > 1 ? ` ${landing.tiedLowest} pubs list one at that price.` : null}
          </span>
        }
        primary={<PendingLink href="/map">Open the map</PendingLink>}
      >
        <p className="drinkBrandDirectory__summary">
          {landing.totalPricedVenues} pubs with a listed {landing.page.serving}.{landing.page.named ? null : " Glass sizes differ."}
          {landing.medianPence !== null && <> The middle price is <strong>{formatPence(landing.medianPence)}</strong>.</>}
        </p>

        <section className="drinkBrandDirectory__prices" aria-labelledby="drink-brand-price-heading">
          <div className="drinkBrandDirectory__sectionHead">
            <h2 id="drink-brand-price-heading">The pubs</h2>
            <span className="drinkBrandDirectory__sectionCount">
              {pricedLandingCountLabel(landing.totalPricedVenues, landing.rows.length)}
            </span>
          </div>
          <PricedLandingRows rows={landing.rows} pintBand={false} />
        </section>

        <nav className="drinkBrandDirectory__areas" aria-label="More London drink prices">
          <h2>More prices</h2>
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
