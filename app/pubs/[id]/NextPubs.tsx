import type { Route } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { slugifyBorough } from "@/lib/boroughs";
import { formatGbp } from "@/lib/formatGbp";

import { cheaperOf, metresLabel, type NearbyPub } from "./NearbyPubs";

function CheaperLine({ pubs }: { pubs: NearbyPub[] }) {
  const pub = cheaperOf(pubs);
  if (!pub?.priceGbp) return null;
  return (
    <li>
      <Link data-pub-action="cheaper" href={`/pubs/${encodeURIComponent(pub.slim.id)}`} prefetch={false}>
        <span>Cheaper nearby: <strong>{pub.slim.name}, {formatGbp(pub.priceGbp)}</strong>, {metresLabel(pub.metres)}</span>
      </Link>
    </li>
  );
}

async function PricedLine({ priced }: { priced: Promise<NearbyPub[]> }) {
  return <CheaperLine pubs={await priced} />;
}

/** The two ways on from a pub page: a cheaper pint close by, and the borough's pubs by price. */
export default function NextPubs({ borough, cheaper }: {
  borough: string | null | undefined;
  /** With a `listed` price here a cheaper pub is likely, so the line holds its height while the prices load. */
  cheaper?: { nearest: NearbyPub[]; priced: Promise<NearbyPub[]>; finished: NearbyPub[] | null; listed: boolean };
}) {
  if (!borough && !cheaper?.nearest.length) return null;
  return (
    <ul className="pubPage__next">
      {cheaper?.finished ? <CheaperLine pubs={cheaper.finished} /> : cheaper ? (
        <Suspense fallback={cheaper.listed && cheaper.nearest.length ? <li className="pubPage__held" aria-hidden="true" /> : null}>
          <PricedLine priced={cheaper.priced} />
        </Suspense>
      ) : null}
      {borough ? (
        <li>
          <Link<string> data-pub-action="guide" href={`/borough/${slugifyBorough(borough)}` as Route} prefetch={false}>
            All {borough} pints by price
          </Link>
        </li>
      ) : null}
    </ul>
  );
}
