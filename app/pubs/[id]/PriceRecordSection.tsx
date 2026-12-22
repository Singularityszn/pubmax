import Link from "next/link";
import { isPubVenueKind } from "@/lib/venueKindFilters";
import { LedgerCommunity, LedgerPriceRecord } from "@/components/ledger/LedgerLive";
import { buildVenueClaims } from "@/lib/ledger";
import type { LedgerPublishedPrice } from "@/lib/ledgerPublishedPrice";
import type { PricedVenue } from "@/lib/priceUpdates";
import { priceHistoryForVenue } from "@/lib/priceHistory.server";
import type { VenueBundlePrices } from "@/lib/venuePriceLane";
import { venuePriceContributionUrl } from "@/lib/venueMapUrl";
import { LOG_PRICE_DOOR_LABEL } from "@/lib/logPriceDoorLabel";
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
      {isPubVenueKind(venue.kind) ? null : (
        <Link<string> className="pubPage__more" href={venuePriceContributionUrl(id)} prefetch={false}>{LOG_PRICE_DOOR_LABEL}</Link>
      )}
      <LedgerCommunity venueId={id} venueName={venue.name} ledgerUrl={`/pubs/${encodeURIComponent(id)}#ledger`} curatedClaims={buildVenueClaims(venue.curation)} />
    </section>
  );
}
