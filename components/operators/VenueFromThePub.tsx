"use client";

// "From the pub" on the venue sheet (launch plan 1 Nov 2026, section 7 item 1;
// launch review G1): the pub's own published word, and under it the quiet
// "Run this pub?" door that opens the operator panel. ONE row in the Overview's
// pub fold, never a section of its own.
//
// WHAT SHOWS. Only what GET /api/operator-facts answers, which is published
// facts alone: a pending or declined proposal never reaches it. Each item says
// its kind (offer, correction, response) and the day the pub said it. A quiz
// or event and a deal for one day are not here: each shows once, open, above
// the pub's listed deals (PubWhatsOn.tsx).
//
// Operator-fact separation follows
// docs/rules/lib-venues-areas-listings-and-nights.md.
// A read that fails renders nothing rather than an empty block.

import { useId } from "react";

import { useAuth } from "@/components/auth/AuthProvider";
import OperatorRailPanel from "@/components/operators/OperatorRailPanel";
import { useOperatorFacts } from "@/components/operators/useOperatorFacts";
import {
  FROM_THE_PUB_LABEL,
  isPubNight,
  OPERATOR_FACT_KIND_LABEL,
  operatorFactAddedLine,
  operatorFactHeadline,
  type PublicOperatorFact,
} from "@/lib/operatorFacts";

import "./venueFromThePub.css";

/** The labelled block itself. Exported for the tests; renders nothing with no facts. */
function FromThePubFacts({ facts }: { facts: readonly PublicOperatorFact[] }) {
  const headingId = useId();
  if (facts.length === 0) return null;
  return (
    <section className="venueFromThePubBlock" aria-labelledby={headingId} data-from-the-pub>
      <h3 className="venueFromThePubHeading" id={headingId}>
        {FROM_THE_PUB_LABEL}
      </h3>
      <ul className="venueFromThePubList">
        {facts.map((fact) => {
          const headline = operatorFactHeadline(fact);
          return (
            <li key={fact.id} className="venueFromThePubItem" data-operator-fact-kind={fact.kind}>
              <p className="venueFromThePubMeta">
                <span className="venueFromThePubKind">{OPERATOR_FACT_KIND_LABEL[fact.kind]}</span>
              </p>
              {headline ? <p className="venueFromThePubTitle">{headline}</p> : null}
              {fact.body ? <p className="venueFromThePubBody">{fact.body}</p> : null}
              <p className="venueFromThePubAdded">
                <time dateTime={fact.publishedAt}>{operatorFactAddedLine(fact)}</time>
              </p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export default function VenueFromThePub({
  venueId,
  venueName,
  claimNoun,
}: {
  venueId: string;
  venueName: string;
  /** What the "Run this pub?" door calls the venue. Null for a kind that has no business page. */
  claimNoun: string | null;
}) {
  const { configured } = useAuth();
  const facts = useOperatorFacts(venueId).filter((fact) => !isPubNight(fact));
  // The panel needs sign-in, so a deployment without it offers no door.
  const door = claimNoun !== null && configured;
  if (facts.length === 0 && !door) return null;

  return (
    <div className="venueFromThePub">
      <FromThePubFacts facts={facts} />
      {door ? <OperatorRailPanel venueId={venueId} venueName={venueName} venueNoun={claimNoun} /> : null}
    </div>
  );
}
