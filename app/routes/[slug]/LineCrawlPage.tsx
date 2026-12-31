import type { Route } from "next";
import Link from "next/link";

import LineCrawlPicker from "@/components/crawls/LineCrawlPicker";
import GuidePubClicks from "@/components/guides/GuidePubClicks";
import SiteNav from "@/components/nav/SiteNav";
import JsonLd from "@/components/seo/JsonLd";
import { RowList, RowListItem } from "@/components/ui/row-list";
import Screen from "@/components/ui/screen";
import { BRAND_NAME } from "@/lib/brandNaming";
import { getCity } from "@/lib/cities";
import { infoPageMetadata } from "@/lib/infoPageMetadata";
import { openingStretch } from "@/lib/lineCrawls";
import { directPairs, lineCrawlPath, lineCrawls, lineCrawlLoader } from "@/lib/lineCrawls.server";
import { pricedLandingJsonLd } from "@/lib/pricedLanding";
import { formatPrice } from "@/lib/venues";

import "@/components/listing/listing.css";
import "@/components/crawls/lineCrawl.css";

type Line = (typeof lineCrawls)[number];

export function lineCrawlMetadata(line: Line) {
  return infoPageMetadata(
    lineCrawlPath(line.slug),
    `${line.name} pub crawl: stops and pint prices`,
    `Plan a free ${line.name} pub crawl. Choose where to start and finish, and see pubs near the stops with a pint price and the distance.`,
  );
}

export default async function LineCrawlPage({ line }: { line: Line }) {
  const stops = await lineCrawlLoader()(line);
  const priced = stops.flatMap(({ pub, observedAt }) => pub ? [{ ...pub, observedAt }] : []);
  const start = openingStretch(line.routes, stops);
  const total = formatPrice(priced.reduce((sum, { price }) => sum + price, 0));
  const title = `${line.name} pub crawl`;
  const groups = [...new Set(lineCrawls.map(({ city }) => city))]
    .map((city) => ({ city, name: getCity(city).displayName, lines: lineCrawls.filter((other) => other.city === city) }));

  return (
    <main id="main" className="routePage listingShell" data-pub-guide="">
      <JsonLd data={pricedLandingJsonLd({
        breadcrumb: [
          { name: BRAND_NAME, path: "/" },
          { name: "Crawl routes", path: "/crawls" },
          { name: title, path: lineCrawlPath(line.slug) },
        ],
        listName: `${title} stops`,
        rows: priced.map((pub, index) => ({ rank: index + 1, venueId: pub.id, venueName: pub.name, observedAt: pub.observedAt })),
        faq: priced.length === 0 ? [] : [{
          question: `How much does the whole ${title} cost?`,
          answer: `We list a recent pint price close to ${priced.length} of the ${stops.length} stops. One pint at each of those pubs comes to ${total}.`,
        }],
      })} />
      <GuidePubClicks />
      <SiteNav active="crawls" />
      <Screen
        kicker={`${getCity(line.city).displayName} crawl by train`}
        title={title}
        lede="Choose where you start and finish. We find pubs with a pint price near the stops in between."
      >
        <details className="lineCrawlLines">
          <summary>Change line</summary>
          {groups.map(({ city, name, lines }) => (
            <section key={city} aria-label={name}>
              <h2>{name}</h2>
              <p>{lines.map((other) => (
                <Link<string> key={other.slug} prefetch={false} href={lineCrawlPath(other.slug) as Route} aria-current={other.slug === line.slug ? "page" : undefined}>{other.name}</Link>
              ))}</p>
            </section>
          ))}
        </details>
        <LineCrawlPicker
          key={line.slug} lineName={line.name} city={line.city} routes={line.routes} direct={directPairs(line)}
          stops={stops.map(({ name, pub }) => ({ name, pub }))} start={start ?? { from: 0, to: 1 }}
        />
        <details className="lineCrawlLines">
          <summary>All {stops.length} stops on the line</summary>
          <RowList label={`Every ${line.name} stop`} className="listingRead">
            {stops.map(({ name, pub }) => (
              <RowListItem
                key={name}
                href={pub ? `/pubs/${encodeURIComponent(pub.id)}` as Route : undefined}
                title={pub ? pub.name : name}
                meta={pub ? `${name}. ${pub.detail}` : "No pub to add here."}
                trailing={pub ? formatPrice(pub.price) : undefined}
              />
            ))}
          </RowList>
        </details>
        <p className="listingSectionDek">
          Every pub is about ten minutes or less from its stop on foot. We never use a pub twice, so a neighbouring stop can be cheaper.
          Check that your train calls at each stop, and the last one home, before you set off.
        </p>
        <p><Link href="/crawls" className="listingLink">All crawl routes</Link></p>
        <p className="listingSectionDek">{line.city === "london"
          ? "Powered by TfL Open Data. Contains OS data © Crown copyright and database rights 2016 and Geomni UK Map data © and database rights [2019]."
          : "Stops © OpenStreetMap contributors."}</p>
      </Screen>
    </main>
  );
}
