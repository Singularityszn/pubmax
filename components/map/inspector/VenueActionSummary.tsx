import type { ReactNode } from "react";

import PriceBadge from "@/components/PriceBadge";
import PriceSourceName from "@/components/venue/PriceSourceName";
import { compactPriceTag, PEEK_AGING_SUFFIX } from "@/components/map/VenuePeekPintPrice";
import { favoritePintPriceEvidence, type Beer } from "@/lib/beers";
import { drinkLensUnknownRowLabel, type CategoryPriceIndexStatus, type MapLensPrice } from "@/lib/mapExperienceLens";
import { priceBand, priceBandAreaForVenue } from "@/lib/priceBand";
import { priceAgeFor } from "@/lib/priceTier";
import { formatTrustDay } from "@/lib/trustPill";
import type { VenueActionCardWalk } from "@/lib/venueActionCard";
import { formatPrice, type Venue } from "@/lib/venues";

export function VenueActionLensPrice({ venueId, price, noun, status, compact = false }: {
  venueId: string;
  price: MapLensPrice | null;
  noun: string | null;
  status: CategoryPriceIndexStatus;
  compact?: boolean;
}) {
  return (
    <span className={compact && price ? "venueCompactPrice" : undefined}>
      {price ? (
        <PriceBadge band={price.category === "beer" ? priceBand(price.priceGbp, priceBandAreaForVenue(venueId)) : null}>
          {formatPrice(price.priceGbp)}
        </PriceBadge>
      ) : <strong>Unknown</strong>}
      {compact && price ? (
        <small className="venuePeekSource">{compactPriceTag(price.source === "community" ? "Community log" : "Published", price.submittedAt ?? price.observedAt)}</small>
      ) : <small>{price?.categoryLabel ?? drinkLensUnknownRowLabel(noun?.toLowerCase() ?? "this view", status)}</small>}
    </span>
  );
}

export function VenueActionFavoritePintPrice({ venue, beer, checking, compact = false }: {
  venue: Venue;
  beer: Beer;
  checking: boolean;
  compact?: boolean;
}) {
  const price = favoritePintPriceEvidence(venue, beer.id);
  if (!price) return <span><small>{checking ? `Checking ${beer.label} price` : `${beer.label} price unavailable`}</small></span>;
  const aging = priceAgeFor("published", price.observedAt) === "aging";
  return (
    <span className={compact ? "venueCompactPrice" : undefined}>
      <PriceBadge band={priceBand(price.priceGbp, priceBandAreaForVenue(venue.id))} className={aging ? "priceBadge--aging" : undefined}>
        {formatPrice(price.priceGbp)}
      </PriceBadge>
      {compact ? (
        <small className="venuePeekSource">{compactPriceTag(price.publisher?.label, price.observedAt)}</small>
      ) : (
        <>
          <small>{beer.label} · <PriceSourceName className="priceSourceLink" label={price.publisher?.label} url={price.publisher?.url} /></small>
          <small>
            {price.observedAt ? `Read ${formatTrustDay(Date.parse(price.observedAt))}` : "Read date not recorded"}
            {aging ? PEEK_AGING_SUFFIX : null}
          </small>
        </>
      )}
    </span>
  );
}

/**
 * The action card's first row: the price, the walk and the ONE coral door
 * (lib/venueActionCard.ts). It was the phone peek's row at the top of the
 * sheet body and it keeps that row's class names, so the price and the door
 * read the same at every width. It left the body when it joined the card:
 * nothing on it appears twice on the sheet.
 *
 * The price cell is handed in, already read by the sheet's one precedence
 * (lib/venuePriceLane.ts through components/map/VenuePeekPintPrice.tsx, or
 * the drink lens's own figure), so this row reads no price of its own.
 */
export default function VenueActionSummary({
  label,
  price,
  walkMinutes,
  planDoor,
  compact = false,
}: {
  /** The row's accessible name, the sheet labels' own summary line. */
  label: string;
  price: ReactNode;
  /** Whole minutes on foot; "far" or "rough" for a shown position that gives no figure; null with no location. */
  walkMinutes: VenueActionCardWalk;
  planDoor: ReactNode;
  compact?: boolean;
}) {
  return (
    <div className="mobileVenuePeekFrame">
      <div className="mobileVenuePeekSummary" aria-label={label} data-compact-price={compact || undefined}>
        {price}
        {!compact ? <span>
          <strong
            className={
              typeof walkMinutes === "number"
                ? "mobileVenuePeekNearMe"
                : walkMinutes === "far"
                  ? "mobileVenuePeekNearMe isPhrase isFar"
                  : "mobileVenuePeekNearMe isPhrase"
            }
          >
            {typeof walkMinutes === "number" ? `${walkMinutes} min` : walkMinutes === "far" ? "Over an hour" : "Near me"}
          </strong>
          <small>{walkMinutes === "rough" ? "Location too rough for walk times" : walkMinutes !== null ? "walk" : "Turn on location for walk times"}</small>
        </span> : null}
        {planDoor}
      </div>
    </div>
  );
}
