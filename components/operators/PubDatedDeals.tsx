"use client";

// A deal the pub put on one day, shown where a drinker looks for deals: beside
// the listed drink deals on the venue sheet and on the pub's page. It is the
// pub's own published word (GET /api/operator-facts), so it says so, and it
// leaves once its night is over.
//
// Operator-fact separation follows
// docs/rules/lib-venues-areas-listings-and-nights.md.

import { useOperatorFacts } from "@/components/operators/useOperatorFacts";
import { FROM_THE_PUB_LABEL, isDatedOffer, operatorFactDayLabel, operatorServiceDay } from "@/lib/operatorFacts";
import { useLiveClock } from "@/lib/useLiveClock";

import "@/components/offers/offers.css";

export default function PubDatedDeals({ venueId }: { venueId: string }) {
  const dated = useOperatorFacts(venueId).filter(isDatedOffer);
  const clock = useLiveClock(60_000, dated.length > 0);
  if (!clock) return null;
  // A page left open past the end of the night drops the deal without a new read.
  const tonight = operatorServiceDay(clock.getTime());
  const deals = dated.filter((deal) => (deal.onDate ?? "") >= tonight);
  if (deals.length === 0) return null;
  return (
    <section className="pubOfferBlock" aria-label="Deals from the pub" data-pub-dated-deals>
      <h3>{FROM_THE_PUB_LABEL}</h3>
      {deals.map((deal) => (
        <div key={deal.id} className="pubOfferDay">
          <p className="pubOfferTime">
            <time dateTime={deal.onDate ?? undefined}>{operatorFactDayLabel(deal.onDate ?? "", clock.getTime())}</time>
          </p>
          {deal.title ? <strong className="pubOfferTitle">{deal.title}</strong> : null}
          {deal.body ? <p className="pubOfferTerms">{deal.body}</p> : null}
        </div>
      ))}
    </section>
  );
}
