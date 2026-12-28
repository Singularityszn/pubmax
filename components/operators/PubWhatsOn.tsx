"use client";

// What a drinker plans a visit around, in the pub's own published words (GET
// /api/operator-facts): a quiz or event, weekly or for one night, and a deal
// for one day. It shows open, above the listed drink deals on the venue sheet
// and on the pub's page, says it is from the pub, and a dated one leaves once
// its night is over. The pub's own words for the time are shown as written.
//
// Operator-fact separation follows
// docs/rules/lib-venues-areas-listings-and-nights.md.

import { useOperatorFacts } from "@/components/operators/useOperatorFacts";
import { FROM_THE_PUB_LABEL, isPubNight, operatorFactDayLabel, operatorServiceDay, pubNightsInOrder } from "@/lib/operatorFacts";
import { useLiveClock } from "@/lib/useLiveClock";

import "@/components/offers/offers.css";

export default function PubWhatsOn({ venueId }: { venueId: string }) {
  const read = useOperatorFacts(venueId).filter(isPubNight);
  const clock = useLiveClock(60_000, read.length > 0);
  if (!clock) return null;
  // A page left open past the end of the night drops it without a new read.
  const tonight = operatorServiceDay(clock.getTime());
  const nights = pubNightsInOrder(read.filter((night) => night.onDate === null || night.onDate >= tonight));
  if (nights.length === 0) return null;
  return (
    <section className="pubOfferBlock" aria-label={FROM_THE_PUB_LABEL} data-pub-whats-on>
      <h3>{FROM_THE_PUB_LABEL}</h3>
      {nights.map((night) => (
        <div key={night.id} className="pubOfferDay" data-operator-fact-kind={night.kind}>
          {night.onDate ? (
            <p className="pubOfferTime">
              <time dateTime={night.onDate}>{operatorFactDayLabel(night.onDate, clock.getTime())}</time>
            </p>
          ) : null}
          {night.title ? <strong className="pubOfferTitle">{night.title}</strong> : null}
          {night.when ? <p className="pubOfferTerms">{night.when}</p> : null}
          {night.body ? <p className="pubOfferTerms">{night.body}</p> : null}
        </div>
      ))}
    </section>
  );
}
