import type { Metadata, Route } from "next";
import { headers } from "next/headers";
import Link from "next/link";

import LondonDrinkExamples from "@/components/borough/LondonDrinkExamples";
import SiteNav from "@/components/nav/SiteNav";
import PriceBadge from "@/components/PriceBadge";
import CheapestAnswerText from "@/components/seo/CheapestAnswerText";
import JsonLd from "@/components/seo/JsonLd";
import EmptyState from "@/components/ui/empty-state";
import { RowList, RowListItem } from "@/components/ui/row-list";
import { cheapestAnswer } from "@/lib/answerFirst";
import { getBoroughHeritageCounts, getBoroughSummaries } from "@/lib/boroughIndex.server";
import { appPageTitle, BRAND_NAME } from "@/lib/brandNaming";
import { loadLondonDrinkExamples } from "@/lib/londonDrinkExamples.server";
import { priceBand } from "@/lib/priceBand";
import { priceConfidence } from "@/lib/priceConfidence";
import { pricedLandingJsonLd } from "@/lib/pricedLanding";
import { formatPrice } from "@/lib/venues";
import BoroughScreen from "./BoroughScreen";

import "@/components/listing/listing.css";
import "./[slug]/borough.css";

const heading = "Cheapest pints in London";
const directory = "London pubs by borough";

export async function generateMetadata(): Promise<Metadata> {
  const first = (await getBoroughSummaries())[0]?.cheapestPint;
  const title = first ? `${heading} by borough` : directory;
  const description = first
    ? `Find cheap drinks in London. Compare listed pints from ${formatPrice(first.evidence.priceGbp)} by borough and see prices for tea, coffee and soft drinks where listed.`
    : "Browse London pubs by borough and plan a night out on the map.";
  return {
    title,
    description,
    alternates: { canonical: "/borough" },
    openGraph: {
      title: appPageTitle(title), description, type: "website", url: "/borough",
      siteName: BRAND_NAME, images: ["/og.png"],
    },
    twitter: { card: "summary_large_image", title: appPageTitle(title), description, images: ["/og.png"] },
  };
}

function pintList(venueId: string, drink: string | null): Route {
  return `/pubs/${encodeURIComponent(venueId)}#${drink ? "pub-pints-title" : "ledger"}` as Route;
}

async function readBoroughGuide(now = Date.now()) {
  const [boroughs, heritageCounts, drinks] = await Promise.all([
    getBoroughSummaries(), getBoroughHeritageCounts(), loadLondonDrinkExamples(now),
  ]);
  const listed = boroughs.flatMap(({ name, cheapestPint }) =>
    cheapestPint ? [{ ...cheapestPint, borough: name }] : [],
  );
  const first = listed[0];
  const ties = first ? listed.filter(({ evidence }) => evidence.priceGbp === first.evidence.priceGbp).length : 0;
  const observedAt = first?.evidence.observedAt;
  const stale = observedAt && priceConfidence({ priceObservedAt: Date.parse(observedAt) }, now).state === "stale";
  return { boroughs, heritageCounts, drinks, listed, first, ties, stale };
}

export default async function BoroughIndexPage() {
  const [guide, requestHeaders] = await Promise.all([readBoroughGuide(), headers()]);
  const { boroughs, heritageCounts, drinks, listed, first, ties, stale } = guide;

  return (
    <main id="main" className="boroughPage listingShell">
      <SiteNav active="borough" />
      {first ? (
        <JsonLd
          nonce={requestHeaders.get("x-nonce") ?? undefined}
          data={pricedLandingJsonLd({
            breadcrumb: [{ name: BRAND_NAME, path: "/" }, { name: heading, path: "/borough" }],
            listName: "Cheapest listed pint in each London borough",
            rows: listed.map(({ venueId, venueName, evidence }, index) => ({
              rank: index + 1, venueId, venueName, observedAt: evidence.observedAt,
            })),
          })}
        />
      ) : null}
      <BoroughScreen
        kicker="By borough"
        title={first ? heading : directory}
        titleId="boroughHeading"
        lede={
          <>
            {first ? (
              <CheapestAnswerText
                answer={cheapestAnswer("pint in our London guides", {
                  priceGbp: first.evidence.priceGbp,
                  venueName: first.venueName,
                  venueSuffix: ` in ${first.borough}`,
                  drink: first.evidence.drinkLabel,
                  observedAt: first.evidence.observedAt,
                })}
                venueHref={pintList(first.venueId, first.evidence.drinkLabel)}
              />
            ) : "Choose a borough to see its pubs on the map."}
            {ties > 1 ? ` ${ties} boroughs share that price.` : null}
            {stale ? " Check this older price at the bar." : null}
            {drinks.length ? <> <Link prefetch={false} href="#cheap-drinks">See other drinks</Link></> : null}
          </>
        }
        mapHref="/map"
        mapLabel="Open the map"
        stationLink
      >
        {boroughs.length === 0 ? (
          <EmptyState
            className="boroughEmpty"
            title="We couldn’t load the boroughs just now."
            action={<Link prefetch={false} href="/map">Open the map instead</Link>}
          />
        ) : (
          <RowList label="London boroughs" className="boroughRows listingRead">
            {boroughs.map((borough) => {
              const historic = heritageCounts.get(borough.slug) ?? 0;
              const pint = borough.cheapestPint;
              return (
                <RowListItem
                  key={borough.slug}
                  className="boroughRow"
                  href={`/borough/${borough.slug}` as Route}
                  title={borough.name}
                  meta={
                    <>
                      {borough.pubCount} {borough.pubCount === 1 ? "pub" : "pubs"}
                      {historic > 0 ? <>, {historic} historic</> : null}
                    </>
                  }
                  detail={pint ? (
                    <p>{[pint.venueName, pint.evidence.drinkLabel, pint.evidence.servingSize].filter(Boolean).join(" · ")}</p>
                  ) : undefined}
                  trailing={pint ? (
                    <Link<string>
                      prefetch={false}
                      href={pintList(pint.venueId, pint.evidence.drinkLabel)}
                      className="boroughLedgerLink"
                      aria-label={`${formatPrice(pint.evidence.priceGbp)} at ${pint.venueName} in ${borough.name}, pint prices`}
                    >
                      <PriceBadge variant="current" band={priceBand(pint.evidence.priceGbp, { city: "london" })}>
                        {formatPrice(pint.evidence.priceGbp)}
                      </PriceBadge>
                    </Link>
                  ) : <span className="listingNoFigure">No pint price</span>}
                />
              );
            })}
          </RowList>
        )}
        <LondonDrinkExamples rows={drinks} />
        <nav className="boroughRoundLinks" aria-label="More London prices">
          <Link prefetch={false} className="listingLink" href="/pint-index">Average pint prices by borough</Link>
          <Link prefetch={false} className="listingLink" href="/drink/guinness">Guinness prices in London</Link>
        </nav>
      </BoroughScreen>
    </main>
  );
}
