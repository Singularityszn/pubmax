import CheapestAnswerText from "@/components/seo/CheapestAnswerText";
import { cheapestAnswer, type CheapestAnswer } from "@/lib/answerFirst";
import type { AreaLanding } from "@/lib/areaLanding";
import type { DrinkBrandAreaLanding } from "@/lib/drinkBrandAreaLanding";
import { formatDrinkTagName } from "@/lib/drinkTagName";
import { nearbyAreaSuffix, pricedLandingCountLabel } from "@/lib/pricedLanding";
import { formatPrice } from "@/lib/venues";

type Landing = AreaLanding | DrinkBrandAreaLanding;

// The map can open a different selection. Only the first ranked row owns this price.
// A first pub listed near the area, rather than in it, is said to be near it.
function areaPintAnswer(landing: Landing): CheapestAnswer {
  const row = landing.rows[0];
  const place = row.nearbyArea ? `around ${landing.areaName}` : `in ${landing.areaName}`;
  const subject = "brandLabel" in landing ? `${landing.brandLabel} pint ${place}` : `pint ${place}`;
  return cheapestAnswer(subject, {
    priceGbp: row.priceGbp,
    venueName: row.venueName,
    venueSuffix: nearbyAreaSuffix(row),
    drink: formatDrinkTagName(row.pintName),
    observedAt: row.observedAt,
  });
}

export function areaPintDescription(landing: Landing) {
  const count = pricedLandingCountLabel(landing.totalPricedVenues, landing.rows.length);
  return `${areaPintAnswer(landing).text} ${count} with listed prices around ${landing.areaName}.`;
}

export default function AreaPintAnswer({ landing }: { landing: Landing }) {
  const drinks = "brandLabel" in landing ? `${landing.brandLabel} pints` : "pint prices";
  return (
    <>
      <p className="drinkBrandDirectory__from">
        <CheapestAnswerText answer={areaPintAnswer(landing)} />
      </p>
      <p className="drinkBrandDirectory__summary">
        {landing.totalPricedVenues} pubs with listed {drinks}.
      </p>
    </>
  );
}

/** The questions the page answers in its copy, for its FAQPage block. */
export function areaPintFaq(landing: Landing): { question: string; answer: string }[] {
  const drink = "brandLabel" in landing ? `${landing.brandLabel} pint` : "pint";
  const area = landing.areaName;
  const median = "medianGbp" in landing ? landing.medianGbp : null;
  return [
    { question: `What is the cheapest ${drink} in ${area}?`, answer: areaPintAnswer(landing).text },
    {
      question: `How many pubs in ${area} list a ${drink} price?`,
      answer: `${landing.totalPricedVenues} pubs in and around ${area} have a listed ${drink} price on PUBMAXX.`,
    },
    ...(median === null
      ? []
      : [{
          question: `How much is a ${drink} in ${area}?`,
          answer: `The middle price is ${formatPrice(median)}, from the cheapest listed ${drink} at each of ${landing.totalPricedVenues} pubs.`,
        }]),
  ];
}
