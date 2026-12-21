import Link from "next/link";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import NoiseNote from "./NoiseNote";
import { LedgerCommunity, LedgerPriceRecord, LedgerReadAloud } from "@/components/ledger/LedgerLive";
import ShareWithFamilyButton from "@/components/ledger/ShareWithFamilyButton";
import OperatorRailPanel from "@/components/operators/OperatorRailPanel";
import { buildVenueClaims } from "@/lib/ledger";
import type { LedgerPublishedPrice } from "@/lib/ledgerPublishedPrice";
import type { PricedVenue } from "@/lib/priceUpdates";
import { priceHistoryForVenue } from "@/lib/priceHistory.server";
import type { VenueBundlePrices } from "@/lib/venuePriceLane";
import { venuePriceContributionUrl } from "@/lib/venueMapUrl";
import { LOG_PRICE_DOOR_LABEL } from "@/lib/logPriceDoorLabel";
import { venueAreaLabel } from "@/lib/venueDisplay";
import "@/app/ledger/[id]/ledger.css";

export default function PriceRecordSection({ venue, bundle, publishedPrice }: {
  venue: PricedVenue;
  bundle: VenueBundlePrices | null;
  publishedPrice: LedgerPublishedPrice;
}) {
  const id = venue.id;
  return (
    <section id="ledger" className="pubPage__section">
      {bundle ? (
        <LedgerPriceRecord
          venueId={id}
          sourcedPrice={venue.sourcedPrice}
          bundle={bundle}
          publishedPrice={publishedPrice}
          history={priceHistoryForVenue(id)}
        />
      ) : <><h2>Price record</h2><p role="status">The price record did not answer just now.</p></>}
      <Link<string> className="pubPage__more" href={venuePriceContributionUrl(id)} prefetch={false}>{LOG_PRICE_DOOR_LABEL}</Link>
      {isPublicRankablePub(venue) && <NoiseNote key={id} venueId={id} venueName={venue.name} />}
      <details className="ledgerSecondaryActions">
        <summary>More actions</summary>
        <div className="ledgerHeadActions">
          <LedgerReadAloud intro={[`The Ledger for ${venue.name}, ${venueAreaLabel(venue)}.`, venue.curation.heritageNote ?? ""]} />
          <ShareWithFamilyButton venueName={venue.name} url={`/pubs/${encodeURIComponent(id)}#ledger`} label="Share this ledger" />
        </div>
      </details>
      <LedgerCommunity venueId={id} venueName={venue.name} ledgerUrl={`/pubs/${encodeURIComponent(id)}#ledger`} curatedClaims={buildVenueClaims(venue.curation)} />
      <OperatorRailPanel venueId={id} venueName={venue.name} />
    </section>
  );
}
