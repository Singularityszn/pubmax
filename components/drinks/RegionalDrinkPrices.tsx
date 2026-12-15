import Link from "next/link";

import { formatObservedDate } from "@/lib/dataFreshnessFormat";
import { formatPence } from "@/lib/formatGbp";
import { PRICED_LANDING_PUBLICATION_FLOORS } from "@/lib/pricedLanding";
import type { RegionalPints } from "@/lib/regionalPubPints.server";
import { median } from "@/lib/zones";

function day(value: string) {
  return <time dateTime={value}>{formatObservedDate(new Date(value))}</time>;
}

export default function RegionalDrinkPrices({ regions, brand, slug }: {
  regions: RegionalPints[];
  brand: string;
  slug: string;
}) {
  const samples = regions.flatMap(({ city, displayName, pubs }) => {
    // A substring or a brand alias can include a different pour, such as Guinness 0.0.
    const matches = pubs.filter(({ pintName }) => pintName?.trim().toLowerCase() === brand.toLowerCase());
    if (matches.length < PRICED_LANDING_PUBLICATION_FLOORS["drink-brand-area"]) return [];
    const prices = matches.map(({ priceGbp }) => Math.round(priceGbp * 100));
    const middle = median(prices);
    const latest = matches[0];
    const first = matches.at(-1);
    if (!latest || !first || middle === null) return [];
    return [{
      city, displayName, count: matches.length, latest, start: first.observedOn,
      low: Math.min(...prices), high: Math.max(...prices), midpoint: Math.round(middle),
    }];
  });
  if (!samples.length) return null;

  return (
    <section id="regional-pints" className="drinkBrandDirectory__context regionalDrink" aria-labelledby="regional-drink-heading">
      <h2 id="regional-drink-heading">{brand} outside London</h2>
      <p>We count each pub once, where its featured pint was {brand} in the last 90 days. Prices can change.</p>
      {samples.map(({ city, displayName, count, latest, start, low, high, midpoint }) => (
        <article key={city} id={`${slug}-${city}`}>
          <h3>How much is a pint of {brand} in and around {displayName}?</h3>
          <p>
            The median was <strong>{formatPence(midpoint)}</strong> across {count} pubs.
            {" "}{low === high ? "All had the same price." : `Prices ranged from ${formatPence(low)} to ${formatPence(high)}.`}
            {" "}We recorded them {start === latest.observedOn ? <>on {day(start)}</> : <>from {day(start)} to {day(latest.observedOn)}</>}.
          </p>
          <Link prefetch={false} href={`/pubs/${encodeURIComponent(latest.id)}`}>
            {latest.name} · {formatPence(Math.round(latest.priceGbp * 100))} on {day(latest.observedOn)}
          </Link>
        </article>
      ))}
    </section>
  );
}
