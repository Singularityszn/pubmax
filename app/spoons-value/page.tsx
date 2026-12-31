import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { SITE_ORGANIZATION_ID } from "@/lib/siteJsonLd";

import SiteNav from "@/components/nav/SiteNav";
import JsonLd from "@/components/seo/JsonLd";
import EmptyState from "@/components/ui/empty-state";
import Screen from "@/components/ui/screen";
import {
  SPOONS_VALUE_MAP_HREF,
  SPOONS_VALUE_NOT_AFFILIATED_LINE,
  SPOONS_VALUE_PAGE_TITLE,
  SPOONS_VALUE_ROUTE,
  spoonsValueLede,
  spoonsValueCuts,
  toTableRow,
} from "@/lib/spoonsValue";
import { checkedTitle } from "@/lib/answerFirst";
import { SPOONS_BEER_TITLE, spoonsBeerDescription, spoonsBeerTitle, spoonsReadDates } from "@/lib/spoonsBeerPrices";
import { loadSpoonsBeerPrices } from "@/lib/spoonsBeerPrices.server";
import { readSpoonsValue } from "@/lib/spoonsValue.server";

import SpoonsBeerPrices from "./SpoonsBeerPrices";
import SpoonsValueHistogram from "./SpoonsValueHistogram";
import SpoonsValueTable from "./SpoonsValueTable";

import "@/components/listing/listing.css";
import "./spoons-value.css";

const SITE_URL = "https://pubmaxxing.com";
const OG_IMAGE = "/og.png?v=20261230-uk-ireland";

// A PUBLIC READING SURFACE, gated exactly as a price surface is: that is, not
// at all. This page takes nothing from anybody.
export async function generateMetadata(): Promise<Metadata> {
  const beers = await loadSpoonsBeerPrices();
  const title = beers ? checkedTitle(spoonsBeerTitle(beers), [beers.readTo]) : SPOONS_VALUE_PAGE_TITLE;
  const description = beers
    ? spoonsBeerDescription(beers)
    : "Every UK Wetherspoon ranked by the alcohol units the best £10 round holds, with the round itself beside each pub.";
  return {
    title,
    description,
    alternates: { canonical: SPOONS_VALUE_ROUTE },
    openGraph: {
      title,
      description,
      type: "website",
      url: SPOONS_VALUE_ROUTE,
      images: [{ url: OG_IMAGE, width: 1200, height: 630, alt: "PUBMAXX nightlife map and planner" }],
    },
    twitter: { card: "summary_large_image", images: [OG_IMAGE], title, description },
  };
}

export default async function SpoonsValuePage({ searchParams }: { searchParams?: Promise<{ cut?: string; q?: string; page?: string }> }) {
  // Per-request CSP nonce (proxy.ts) for the JSON-LD block, as every other
  // JsonLd call site passes: see components/seo/JsonLd.tsx for why a data
  // block takes one.
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  const [read, beers] = await Promise.all([readSpoonsValue(), loadSpoonsBeerPrices()]);
  const beerPrices = beers ? (
    <>
      <p className="spoonsBeerRead">{`Pints at ${beers.pubCount} pubs, prices read ${spoonsReadDates(beers)}`}</p>
      <SpoonsBeerPrices summary={beers} />
    </>
  ) : null;
  const noBeerPrices = <p className="spoonsBeerRead">We can’t show beer prices right now.</p>;

  if (read.status !== "ready" || !read.pack) {
    return (
      <>
        <SiteNav />
        <main className="spoonsPage listingShell" id="main">
          <Screen title={SPOONS_BEER_TITLE}>{beerPrices ?? noBeerPrices}</Screen>
          <EmptyState title={SPOONS_VALUE_PAGE_TITLE}>
            {read.status === "unavailable"
              ? "The ranking would not load. Reload the page."
              : "Nothing is ranked here yet."}
          </EmptyState>
        </main>
      </>
    );
  }

  const { pack, modalMilliunits } = read;
  const rows = pack.rows.map(toTableRow);
  const cuts = spoonsValueCuts(rows);
  const params = await searchParams;
  const cut = cuts.find((option) => option.id === params?.cut)?.id ?? "all";
  const query = typeof params?.q === "string" ? params.q : "";
  const page = Number.parseInt(typeof params?.page === "string" ? params.page : "1", 10);
  const best = rows[0];
  const worst = rows.at(-1);
  const pinned = rows.filter((row) => row.venueId).length;

  // A Dataset rather than an Article: the page IS the table.
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Dataset",
    name: SPOONS_VALUE_PAGE_TITLE,
    description: `Alcohol units per £10 at ${pack.count} UK Wetherspoon pubs, with the cheapest qualifying round beside each.`,
    url: `${SITE_URL}${SPOONS_VALUE_ROUTE}`,
    isAccessibleForFree: true,
    dateModified: pack.provenance.retrievedAt,
    creator: {
      "@type": "Person",
      name: pack.provenance.author,
    },
    publisher: { "@id": SITE_ORGANIZATION_ID },
    isBasedOn: pack.provenance.sourceUrl,
    variableMeasured: "Alcohol units £10 buys, by pub",
    measurementTechnique:
      "The cheapest qualifying round under £10 read off each pub's own menu, costed and totalled in units. Every basket re-costed and re-totalled here before publication.",
  };

  return (
    <>
      <SiteNav />
      <main className="spoonsPage listingShell" id="main">
        <JsonLd data={jsonLd} nonce={nonce} />
        <Screen
          title={beerPrices ? SPOONS_BEER_TITLE : SPOONS_VALUE_PAGE_TITLE}
          // No lede: the table IS the answer, and one short paragraph under it
          // is all the words a phone can afford above the first row.
          // The doors go under the table too (screen.tsx, actionsAfterContent).
          actionsAfterContent
          primary={
            <Link<string> prefetch={false} href={SPOONS_VALUE_MAP_HREF}>
              See it on the map
            </Link>
          }
        >
          {beerPrices ?? noBeerPrices}
          {beerPrices ? <h2 className="listingSectionTitle">{SPOONS_VALUE_PAGE_TITLE}</h2> : null}
          {best && worst ? (
            <p className="spoonsLede">
              {spoonsValueLede(worst.milliunits, best.milliunits, modalMilliunits)}
            </p>
          ) : null}

          <p className="spoonsSourceNote">
            <Link<string> prefetch={false} href={SPOONS_VALUE_MAP_HREF}>Open the Spoons map</Link>
          </p>
          <SpoonsValueTable rows={rows} cuts={cuts} cut={cut} query={query} page={Number.isFinite(page) ? page : 1} />

          <SpoonsValueHistogram rows={rows} />

          <div className="spoonsCredit">
            <p>{`${pinned} of these pubs open on our map.`}</p>
            <p className="spoonsCreditLine">
              {SPOONS_VALUE_NOT_AFFILIATED_LINE}
            </p>
          </div>
        </Screen>
      </main>
    </>
  );
}
