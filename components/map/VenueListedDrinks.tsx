"use client";

import { useMemo } from "react";

import PriceBadge from "@/components/PriceBadge";
import type { CommunityPrice } from "@/lib/communityPrice";
import type { MapDrinkChipId } from "@/lib/mapDrinkChips";
import { venueListedDrinkRows } from "@/lib/venueListedDrinks";
import { venueMenuForInspector } from "@/lib/venueMenu";
import { venuePriceUpdatesOf } from "@/lib/venuePriceUpdates";
import { isPubVenue } from "@/lib/venueKindFilters";
import { priceBand, priceBandAreaForVenue } from "@/lib/priceBand";
import { formatPrice, type Venue } from "@/lib/venues";

import "./venueDrinkPrices.css";

const WINE: readonly MapDrinkChipId[] = ["wine"];

/**
 * The pub's own menu prices for the map's drinks, open on the phone sheet.
 * Only the resting pint view of a pub shows them. A wine price a drinker
 * logged already prints above, so the menu's wine row stays out.
 */
export default function VenueListedDrinks({ venue, communityRows, resting }: {
  venue: Venue;
  communityRows: readonly CommunityPrice[] | undefined;
  resting: boolean;
}) {
  const shown = resting && isPubVenue(venue);
  const winePriced = communityRows?.some((row) => row.drinkCategory === "wine") ?? false;
  const rows = useMemo(
    () => (shown ? venueListedDrinkRows(venueMenuForInspector(venue, venuePriceUpdatesOf(venue).drink), winePriced ? WINE : undefined) : []),
    [shown, venue, winePriced],
  );
  if (rows.length === 0) return null;
  return (
    <section className="venueDrinkPrices venueDrinkPrices--card" aria-label={`Menu prices at ${venue.name}`}>
      <ul className="venueDrinkPricesList">
        {rows.map((row) => (
          <li key={row.id} className="venueDrinkPriceRow venueDrinkPriceRow--listed">
            <span className="venueDrinkPriceTag">
              {row.label}
              {row.unit === "Pint" ? null : <small> {row.unit}</small>}
            </span>
            <PriceBadge className="venueDrinkPriceFigure" band={row.unit === "Pint" ? priceBand(row.priceGbp, priceBandAreaForVenue(venue.id, venue)) : null}>{formatPrice(row.priceGbp)}</PriceBadge>
          </li>
        ))}
      </ul>
    </section>
  );
}
