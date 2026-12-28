import type { Route } from "next";

import { RowList, RowListItem } from "@/components/ui/row-list";
import { drinkBrandPlaceRoute, type DrinkBrandPlaceLanding } from "@/lib/drinkBrandPlaceLanding";
import { formatPrice } from "@/lib/venues";

/** Links from a borough or station page to its pages for one beer. */
export default function PlaceBeerLinks({ landings, className }: { landings: readonly DrinkBrandPlaceLanding[]; className?: string }) {
  if (!landings[0]) return null;
  return (
    <section className={className} aria-labelledby="place-beer-links">
      <h2 id="place-beer-links">Cheapest listed pint by beer {landings[0].placePhrase}</h2>
      <RowList className="boroughRows listingRead">
        {landings.map((landing) => {
          const cheapest = landing.rows[0];
          return (
            <RowListItem
              key={landing.brandSlug}
              href={drinkBrandPlaceRoute(landing) as Route}
              title={landing.brandLabel}
              meta={cheapest.venueName}
              detail={landing.medianGbp !== null && (
                <p>Median {formatPrice(landing.medianGbp)} across {landing.totalPricedVenues} pubs</p>
              )}
              trailing={formatPrice(cheapest.priceGbp)}
            />
          );
        })}
      </RowList>
    </section>
  );
}
