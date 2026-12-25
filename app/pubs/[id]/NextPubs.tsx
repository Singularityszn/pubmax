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

const held = <li className="pubPage__held" aria-hidden="true" />;

/** With nothing cheaper the row stays empty, so the page below never moves under a thumb. */
async function PricedLine({ priced }: { priced: Promise<NearbyPub[]> }) {
  const pubs = await priced;
  return cheaperOf(pubs) ? <CheaperLine pubs={pubs} /> : held;
}

/** The two ways on from a pub page: the borough's pubs by price, and a cheaper pint close by. */
export default function NextPubs({ borough, cheaper }: {
  borough: string | null | undefined;
  /** Only for a pub with a listed pint. Its line is last and holds its height, so nothing moves while the prices load. */
  cheaper?: { priced: Promise<NearbyPub[]>; finished: NearbyPub[] | null } | null;
}) {
  if (!borough && !cheaper) return null;
  return (
    <ul className="pubPage__next">
      {borough ? (
        <li>
          <Link<string> data-pub-action="guide" href={`/borough/${slugifyBorough(borough)}` as Route} prefetch={false}>
            All {borough} pints by price
          </Link>
        </li>
      ) : null}
      {cheaper?.finished ? <CheaperLine pubs={cheaper.finished} /> : cheaper ? (
        <Suspense fallback={held}>
          <PricedLine priced={cheaper.priced} />
        </Suspense>
      ) : null}
    </ul>
  );
}
