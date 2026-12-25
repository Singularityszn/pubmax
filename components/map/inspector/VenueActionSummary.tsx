"use client";

import type { ReactNode } from "react";
import { createPortal } from "react-dom";

import PriceBadge from "@/components/PriceBadge";
import { favoritePintPriceEvidence, type Beer } from "@/lib/beers";
import type { CommunityPrice } from "@/lib/communityPrice";
import { drinkNounInSentence } from "@/lib/drinkBrands";
import { cheapestOtherDrinkPrice } from "@/lib/drinkLanes";
import type { DrinkCategory } from "@/lib/drinks";
import { listedPourDrinkLabel } from "@/lib/landingNonBeerEligibility";
import { drinkLensUnknownRowLabel, drinkLensUnknownSentence, type CategoryPriceIndexStatus, type MapLensPrice } from "@/lib/mapExperienceLens";
import { priceBand, priceBandAreaForVenue } from "@/lib/priceBand";
import type { VenueActionCardWalk } from "@/lib/venueActionCard";
import { formatPrice, type Venue } from "@/lib/venues";
import { lensPriceLabel } from "@/lib/venueShareLens";

import { useVenueHeroPriceSlot } from "./venueHeroPriceSlot";
import "./venueActionLensPrice.css";

export function VenueActionLensPrice({ venueId, price, noun, status, compact = false, lane = null, communityRows, pintGbp = null }: {
  venueId: string;
  price: MapLensPrice | null;
  noun: string | null;
  status: CategoryPriceIndexStatus;
  compact?: boolean;
  /** The lens's own drink; null for a lens that joins several. */
  lane?: DrinkCategory | null;
  /** This pub's logged prices, for the drink it does price when the lens's is missing. */
  communityRows?: readonly CommunityPrice[];
  /** The pub's own pint, as its pin gives it. Null when the pub has only an estimate. */
  pintGbp?: number | null;
}) {
  const hero = useVenueHeroPriceSlot();
  // Once the read has answered, a missing figure is a sentence, not "Unknown",
  // and it names the cheapest other drink here, never a soft drink.
  if (!price && status === "ready") {
    const other = lane ? cheapestOtherDrinkPrice(communityRows, lane, pintGbp) : null;
    return (
      <span className="venueActionLensAbsent" data-lens-price-absent="">
        <strong>{drinkLensUnknownSentence(noun ? drinkNounInSentence(noun) : "drink", status)}</strong>
        {other ? (
          <small>
            {other.label} {formatPrice(other.priceGbp)}
          </small>
        ) : null}
      </span>
    );
  }
  return (
    <span className={compact && price ? "venueCompactPrice" : undefined}>
      {price ? (
        <PriceBadge size={hero ? "display" : undefined} band={price.category === "beer" ? priceBand(price.priceGbp, priceBandAreaForVenue(venueId)) : null}>
          {formatPrice(price.priceGbp)}
        </PriceBadge>
      ) : <strong>Unknown</strong>}
      {price && (price.drinkLabel || !compact) ? <small>{lensPriceLabel(price)}</small> : !price ? <small>{drinkLensUnknownRowLabel(noun ? drinkNounInSentence(noun) : "this view", status)}</small> : null}
    </span>
  );
}

export function VenueActionFavoritePintPrice({ venue, beer, checking, compact = false }: {
  venue: Venue;
  beer: Beer;
  checking: boolean;
  compact?: boolean;
}) {
  const hero = useVenueHeroPriceSlot();
  const price = favoritePintPriceEvidence(venue, beer.id);
  if (!price) return <span><small>{checking ? "Loading…" : `${beer.label} price unavailable`}</small></span>;
  return (
    <span className={compact ? "venueCompactPrice" : undefined}>
      <PriceBadge size={hero ? "display" : undefined} band={priceBand(price.priceGbp, priceBandAreaForVenue(venue.id, venue))}>
        {formatPrice(price.priceGbp)}
      </PriceBadge>
      <small>{listedPourDrinkLabel({ drink: beer.label, servingSize: "pint" })}</small>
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
  const heroPriceSlot = useVenueHeroPriceSlot();
  return (
    <div className="mobileVenuePeekFrame">
      <div className="mobileVenuePeekSummary" aria-label={label} data-compact-price={compact || undefined}>
        {heroPriceSlot ? createPortal(price, heroPriceSlot) : price}
        {!compact ? <span>
          <strong
            className={
              typeof walkMinutes === "number"
                ? "mobileVenuePeekNearMe"
                : walkMinutes === "far"
                  ? "mobileVenuePeekNearMe isPhrase isFar"
                  : walkMinutes === "rough" ? "mobileVenuePeekNearMe isPhrase" : "mobileVenuePeekNearMe isPhrase isUnlocated"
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
