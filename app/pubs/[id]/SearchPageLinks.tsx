import type { Route } from "next";
import Link from "next/link";

import { slugifyBorough } from "@/lib/boroughs";
import type { SearchPubPage } from "@/lib/searchPubPages.server";

function distanceLabel(metres: number) {
  return metres < 1000 ? `${Math.max(1, metres)}\u00a0m` : `${(metres / 1000).toFixed(1)}\u00a0km`;
}

/** Links from one national pub page to the others that search may list, so a crawler reaches each by a link. */
export default function SearchPageLinks({ page }: { page: SearchPubPage }) {
  return (
    <section className="pubPage__section" aria-labelledby="pub-nearby-title">
      <h2 id="pub-nearby-title">More pubs with drink prices</h2>
      <p className="pubPage__note">Distances are as the crow flies.</p>
      <ul className="pubPage__nearby">
        {page.nearby.map(({ id, name, metres }) => (
          <li key={id}>
            <Link href={`/pubs/${encodeURIComponent(id)}`} prefetch={false}>
              <span>{name}</span>
              <span>{distanceLabel(metres)}</span>
            </Link>
          </li>
        ))}
        {page.borough ? (
          <li>
            <Link<string> href={`/borough/${slugifyBorough(page.borough)}` as Route} prefetch={false}>
              Cheapest pints in {page.borough}
            </Link>
          </li>
        ) : null}
      </ul>
    </section>
  );
}
