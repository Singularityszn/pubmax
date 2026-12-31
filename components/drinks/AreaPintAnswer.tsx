import CheapestAnswerText from "@/components/seo/CheapestAnswerText";
import { cheapestAnswer, type CheapestAnswer } from "@/lib/answerFirst";
import type { AreaLanding } from "@/lib/areaLanding";
import type { CityPintLanding } from "@/lib/cityPintLanding";
import type { DrinkBrandAreaLanding } from "@/lib/drinkBrandAreaLanding";
import type { DrinkBrandPlaceLanding } from "@/lib/drinkBrandPlaceLanding";
import { formatDrinkTagName } from "@/lib/drinkTagName";
import { currencyForVenueId } from "@/lib/formatGbp";
import { nearbyAreaSuffix, pricedLandingCountLabel } from "@/lib/pricedLanding";
import { priceStandingFigure, priceStandingFor } from "@/lib/priceTier";
import { formatPrice } from "@/lib/venues";

type Landing = AreaLanding | DrinkBrandAreaLanding | DrinkBrandPlaceLanding | CityPintLanding;

/** One place, one currency: the first row's pub names it. */
function landingCurrency(landing: Landing) {
  return currencyForVenueId(landing.rows[0].venueId);
}

/** Where the pubs are: a borough or station page names its own place, an area its neighbourhood. */
function placeWords(landing: Landing, nearby: boolean): string {
  if ("placePhrase" in landing) return landing.placePhrase;
  return nearby ? `around ${landing.areaName}` : `in ${landing.areaName}`;
}

// The map can open a different selection. Only the first ranked row owns this price.
// A first pub listed near the area, rather than in it, is said to be near it.
function areaPintAnswer(landing: Landing): CheapestAnswer {
  const row = landing.rows[0];
  const place = placeWords(landing, Boolean(row.nearbyArea));
  const subject = "brandLabel" in landing ? `${landing.brandLabel} pint ${place}` : `pint ${place}`;
  return cheapestAnswer(subject, {
    priceGbp: row.priceGbp,
    currency: landingCurrency(landing),
    venueName: row.venueName,
    venueSuffix: nearbyAreaSuffix(row),
    drink: formatDrinkTagName(row.pintName),
    observedAt: row.observedAt,
  });
}

// The ranked list can be truncated. Its visible rows are not the median sample.
function areaMedianText(landing: Landing): string | null {
  if (!("areaEstimate" in landing) || landing.areaEstimate?.basis !== "area_median") return null;
  const estimate = landing.areaEstimate;
  const figure = priceStandingFigure(priceStandingFor({ estimate }));
  return figure ? `The median ${landing.brandLabel} price across ${estimate.sampleSize} pubs is ${figure}.` : null;
}

export function areaPintDescription(landing: Landing) {
  const typical = areaMedianText(landing);
  if (typical) return `${areaPintAnswer(landing).text} ${typical}`;
  const count = pricedLandingCountLabel(landing.totalPricedVenues, landing.rows.length);
  return `${areaPintAnswer(landing).text} ${count} with listed prices ${placeWords(landing, true)}.`;
}

export default function AreaPintAnswer({ landing }: { landing: Landing }) {
  const typical = areaMedianText(landing);
  const drinks = "brandLabel" in landing ? `${landing.brandLabel} pints` : "pint prices";
  return (
    <>
      <p className="drinkBrandDirectory__from">
        <CheapestAnswerText answer={areaPintAnswer(landing)} />
      </p>
      <p className="drinkBrandDirectory__summary">
        {typical ?? `${landing.totalPricedVenues} pubs with listed ${drinks}.`}
        {"averageGbp" in landing && landing.averageGbp !== null ? ` The average is ${formatPrice(landing.averageGbp, landingCurrency(landing))}.` : null}
      </p>
    </>
  );
}

/** The questions the page answers in its copy, for its FAQPage block. */
export function areaPintFaq(landing: Landing): { question: string; answer: string }[] {
  const drink = "brandLabel" in landing ? `${landing.brandLabel} pint` : "pint";
  const place = placeWords(landing, false);
  const typical = areaMedianText(landing);
  const median = "medianGbp" in landing ? landing.medianGbp : null;
  const average = "averageGbp" in landing ? landing.averageGbp : null;
  return [
    { question: `What is the cheapest ${drink} ${place}?`, answer: areaPintAnswer(landing).text },
    {
      question: `How many pubs ${place} list a ${drink} price?`,
      answer: `${landing.totalPricedVenues} pubs ${placeWords(landing, true)} have a listed ${drink} price on PUBMAXX.`,
    },
    ...(typical && "brandLabel" in landing ? [{
      question: `How much is a pint of ${landing.brandLabel} ${place}?`,
      answer: `${typical} Each pub contributes its lowest listed price for this beer.`,
    }] : []),
    ...(median === null
      ? []
      : [{
          question: `How much is a pint ${"brandLabel" in landing ? `of ${landing.brandLabel} ` : ""}${place}?`,
          answer: average === null
            ? `The middle price is ${formatPrice(median, landingCurrency(landing))}, from the cheapest listed ${drink} at each of ${landing.totalPricedVenues} pubs.`
            : `The average is ${formatPrice(average, landingCurrency(landing))} and the middle price is ${formatPrice(median, landingCurrency(landing))}, from the cheapest listed ${drink} at each of ${landing.totalPricedVenues} pubs.`,
        }]),
  ];
}
