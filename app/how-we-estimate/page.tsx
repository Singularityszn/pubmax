import type { Metadata } from "next";
import Link from "next/link";

import SiteNav from "@/components/nav/SiteNav";
import Kicker from "@/components/ui/kicker";
import { appPageTitle, metadataSiteName } from "@/lib/brandNaming";

import "../legal.css";

const PAGE_TITLE = "How prices work";
const PAGE_DESCRIPTION =
  "See pub prices, plan your stops and earn points when you log what you paid.";

export const metadata: Metadata = {
  title: PAGE_TITLE,
  description: PAGE_DESCRIPTION,
  alternates: { canonical: "/how-we-estimate" },
  openGraph: {
    title: appPageTitle(PAGE_TITLE),
    description: PAGE_DESCRIPTION,
    url: "https://pubmaxxing.com/how-we-estimate",
    siteName: metadataSiteName(),
    type: "website",
  },
};

export default function HowWeEstimatePage() {
  return (
    <>
      <SiteNav />
      <main id="main" className="legalPage">
        <header className="legalHead">
          <Kicker>Prices</Kicker>
          <h1 className="legalTitle">How prices work</h1>
          <p className="legalLede">
            Prices are shown without labels. If we have no price, we say so.
          </p>
        </header>
        <section className="legalSection" aria-labelledby="prices">
          <h2 id="prices" className="legalH2">Compare your drinks</h2>
          <p className="legalBody">
            Compare the same drink and serving size across pubs. A Plan total
            uses one drink per person at each stop.
          </p>
          <p className="legalBody">
            You earn points when you log what you paid.
          </p>
          <p className="legalBody">
            <Link href="/pint-index" className="legalLink">Explore the Pint Index</Link>
          </p>
        </section>
      </main>
    </>
  );
}
