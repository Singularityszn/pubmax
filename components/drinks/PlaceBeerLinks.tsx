import type { Route } from "next";
import Link from "next/link";
import { Fragment } from "react";

import { drinkBrandPlaceRoute, type DrinkBrandPlaceLanding } from "@/lib/drinkBrandPlaceLanding";

/** Links from a borough or station page to its pages for one beer. */
export default function PlaceBeerLinks({ landings, className }: { landings: readonly DrinkBrandPlaceLanding[]; className?: string }) {
  if (landings.length === 0) return null;
  return (
    <section className={className} aria-labelledby="place-beer-links">
      <h2 id="place-beer-links">Cheapest pint of each beer</h2>
      <p>
        {landings.map((landing, index) => (
          <Fragment key={landing.brandSlug}>
            {index > 0 ? " · " : null}
            <Link<string> prefetch={false} className="listingLink" href={drinkBrandPlaceRoute(landing) as Route}>
              {landing.brandLabel}
            </Link>
          </Fragment>
        ))}
      </p>
    </section>
  );
}
