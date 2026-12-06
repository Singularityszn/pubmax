import { ChevronDown } from "lucide-react";

import { OutCardBody } from "@/components/out/OutCard";
import { OutListingPubPair } from "@/components/out/OutListingPubPair";
import { trackEvent } from "@/lib/analytics";
import { outCardSource } from "@/lib/out/attribution";
import { outRowHasPintBefore } from "@/lib/out/venueId";
import type { WhatsOnRow } from "@/lib/whatsOn";

import "./tonightLater.css";

const VISIBLE = 4;

/**
 * Gigs and shows tonight, each with the nearest priced pub for a pint before.
 *
 * Ticketmaster lists theatres and arenas, never pubs, so these rows stay out
 * of the lede. A row shows here only when a pub with a dated, sourced price is
 * a short walk away (lib/out/venueMatch.ts attachPintBefore).
 */
export default function TonightEventsPintBefore({ rows }: { rows: readonly WhatsOnRow[] }) {
  const paired = rows.filter(outRowHasPintBefore);
  if (paired.length === 0) return null;
  const lead = paired.slice(0, VISIBLE);
  const rest = paired.slice(VISIBLE);
  return (
    <section
      className="tonightEventsPintBefore tonightSection"
      aria-labelledby="tonight-events-title"
      data-testid="tonight-events-pint-before"
    >
      <h2 className="tonightSectionTitle" id="tonight-events-title">
        Gigs and shows tonight
      </h2>
      <ul className="outGroupList">{lead.map(EventRow)}</ul>
      {rest.length > 0 ? (
        <details className="tonightChainMore">
          <summary className="tonightChainMoreToggle">
            <ChevronDown size={14} aria-hidden="true" className="tonightChainMoreChevron" />
            {rest.length === 1 ? "One more event" : `${rest.length} more events`}
          </summary>
          <ul className="outGroupList">{rest.map(EventRow)}</ul>
        </details>
      ) : null}
    </section>
  );
}

function EventRow(row: WhatsOnRow) {
  return (
    <li key={row.id} className="outListingRow" data-testid="out-listing-row">
      <div className="outListingGig">
        <OutCardBody
          row={row}
          titleLevel={4}
          onOpen={() => trackEvent("out_card_opened", { source: outCardSource(row.source.label) })}
        />
      </div>
      <OutListingPubPair row={row} />
    </li>
  );
}
