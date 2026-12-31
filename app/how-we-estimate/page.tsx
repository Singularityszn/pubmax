import type { Metadata } from "next";
import Link from "next/link";

import SiteNav from "@/components/nav/SiteNav";
import Kicker from "@/components/ui/kicker";
import { infoPageMetadata } from "@/lib/infoPageMetadata";

import "../legal.css";

const PAGE_TITLE = "How prices work";
const PAGE_DESCRIPTION =
  "See pub prices and compare the same drink across pubs.";

export const metadata: Metadata = infoPageMetadata("/how-we-estimate", PAGE_TITLE, PAGE_DESCRIPTION);

export default function HowWeEstimatePage() {
  return (
    <>
      <SiteNav />
      <main id="main" className="legalPage">
        <header className="legalHead">
          <Kicker>Prices</Kicker>
          <h1 className="legalTitle">How prices work</h1>
          <p className="legalLede">
            A listed price is what a pub charged for a drink when we recorded it. The price at the bar can change.
          </p>
        </header>
        <section className="legalSection" aria-labelledby="records">
          <h2 id="records" className="legalH2">Where do the prices come from?</h2>
          <p className="legalBody">
            From pub menus, published price lists and prices people log. If a pub has no recorded price, the map can show a local estimate. Estimates never count in the cheapest pint rankings.
          </p>
          <p className="legalBody">
            On the London drink guides, we count each pub once at its lowest listed price for that drink.
            The median is the middle price across the full list, even when the page shows only a shorter list.
            For an even number of pubs, we average the two middle prices.
          </p>
          <p className="legalBody">
            Paid a different price? Find the pub on the <Link className="legalLink" href="/map" prefetch={false}>London map</Link> and log what you paid.
          </p>
        </section>
        <section className="legalSection" aria-labelledby="prices">
          <h2 id="prices" className="legalH2">Compare your drinks</h2>
          <p className="legalBody">
            Compare the same drink and serving size across pubs. A Plan total
            uses one drink per person at each stop.
          </p>
          <p className="legalBody">
            <Link href="/pint-index" className="legalLink">Explore the Pint Index</Link>
          </p>
        </section>
      </main>
    </>
  );
}
