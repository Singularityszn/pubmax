import Link from "next/link";
import { Fragment } from "react";

import PalCardPrice from "@/components/pal/PalCardPrice";
import PalRecommendationMap from "@/components/pal/PalRecommendationMap";
import { palCardHasPriceAttribution, type PalCard } from "@/lib/palChat";
import { venueMapUrl } from "@/lib/venueMapUrl";

export default function PalVoiceResults({ cards, recommendationCards }: { cards: PalCard[]; recommendationCards: PalCard[] }) {
  if (!cards.some((card) => card.venueId)) return null;
  return (
    <div className="palVoiceResults">
      <PalRecommendationMap cards={recommendationCards} />
      <ul aria-label="Pubs from the voice answer">
        {cards.filter((card) => card.venueId).map((card) => (
          <li key={card.key}>
            <Link<string> href={venueMapUrl(card.venueId)} prefetch={false}>{card.title}</Link>{" "}
            <PalCardPrice card={card} />{" "}
            {palCardHasPriceAttribution(card) ? null : card.provenance.url ? <a href={card.provenance.url} target="_blank" rel="noreferrer noopener">{card.provenance.label}</a> : <span>{card.provenance.label}</span>}
            {[card.menuEvidence?.caloriesProvenance, card.menuEvidence?.dietaryProvenance].map((field, index) => field ? (
              <Fragment key={index}>
                {" "}
                <a href={field.sourceUrl} target="_blank" rel="noreferrer noopener">
                  {index === 0 ? "Calorie source" : "Dietary source"}: {field.source}
                </a>
              </Fragment>
            ) : null)}
            {card.note ? <p>{card.note}</p> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
