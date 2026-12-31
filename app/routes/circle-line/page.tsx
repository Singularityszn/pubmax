import type { Route } from "next";
import Link from "next/link";

import GuidePubClicks from "@/components/guides/GuidePubClicks";
import SiteNav from "@/components/nav/SiteNav";
import JsonLd from "@/components/seo/JsonLd";
import { RowList, RowListItem } from "@/components/ui/row-list";
import Screen from "@/components/ui/screen";
import { BRAND_NAME } from "@/lib/brandNaming";
import { CIRCLE_LINE_CRAWL_PATH, circleLineStationName, loadCircleLineCrawl } from "@/lib/circleLineCrawl.server";
import { formatDistance } from "@/lib/formatDistance";
import { infoPageMetadata } from "@/lib/infoPageMetadata";
import { pricedLandingJsonLd } from "@/lib/pricedLanding";
import { stationSlug } from "@/lib/stationSearch";
import { formatPrice } from "@/lib/venues";

import "@/components/listing/listing.css";

// Prerendered like the named routes beside it: bundled prices only, nothing about a viewer.
export const dynamic = "force-static";
export const revalidate = 3600;

export const metadata = infoPageMetadata(
  CIRCLE_LINE_CRAWL_PATH,
  "Circle Line pub crawl: every stop with pint prices",
  "A free Circle Line pub crawl. See a cheap pint near each station on the loop, in order from Paddington, with the price and how far the pub is.",
);

function stopDistance(metres: number) {
  return formatDistance(metres, { roundToMetres: 10, metres: (value) => `${value} m`, kilometres: (value) => `${value.toFixed(1)} km` });
}

export default async function CircleLineCrawlPage() {
  const stops = await loadCircleLineCrawl();
  const priced = stops.flatMap(({ pub }) => pub ? [pub] : []);
  const total = formatPrice(priced.reduce((sum, { price }) => sum + price, 0));
  const cost = `One pint at each of the ${priced.length} pubs comes to ${total}.`;

  return (
    <main id="main" className="routePage listingShell" data-pub-guide="">
      <JsonLd data={pricedLandingJsonLd({
        breadcrumb: [
          { name: BRAND_NAME, path: "/" },
          { name: "Crawl routes", path: "/crawls" },
          { name: "Circle Line pub crawl", path: CIRCLE_LINE_CRAWL_PATH },
        ],
        listName: "Circle Line pub crawl stops",
        rows: priced.map(({ venue, evidence }, index) => ({
          rank: index + 1,
          venueId: venue.id,
          venueName: venue.name,
          observedAt: evidence?.observedAt,
        })),
        faq: [
          { question: "How many stops are on the Circle Line pub crawl?", answer: `There are ${stops.length} stations on the Circle Line loop, so the full crawl has ${stops.length} stops.` },
          { question: "How much does the Circle Line pub crawl cost?", answer: `${cost} That uses the cheapest listed pint within about ten minutes on foot of each station, with no pub used twice.` },
        ],
      })} />
      <GuidePubClicks />
      <SiteNav active="crawls" />
      <Screen
        kicker="Pub crawl route"
        title="Circle Line pub crawl"
        lede={`${priced.length} pubs around the loop, one for each station, picked for a cheap pint. ${cost}`}
        primary={<Link prefetch={false} href="/map">Open the map</Link>}
        secondary={<Link href="/crawls">All crawl routes</Link>}
      >
        <p className="listingSectionDek">
          {priced.length} pubs is too many for one night. Pick four or five stops in a row, or spread the loop over the year.
          Every pub is about ten minutes or less from its station on foot. We never use a pub twice, so a neighbouring stop can be cheaper. Check the last train before you set off.
        </p>
        <RowList label="Circle Line pub crawl stops" className="listingRead">
          {stops.map(({ station, pub }, index) => {
            const name = circleLineStationName(station);
            return (
              <RowListItem
                key={station.name}
                lead={index + 1}
                href={(pub ? `/pubs/${encodeURIComponent(pub.venue.id)}` : `/stations/${stationSlug(station.name)}`) as Route}
                title={pub ? pub.venue.name : name}
                meta={pub
                  ? `${name}. ${stopDistance(pub.distanceMetres)} ${pub.street ? "estimated walk" : "in a straight line"}.${pub.evidence?.drinkLabel ? ` ${pub.evidence.drinkLabel}.` : ""}`
                  : "No listed pint close by. See the pubs further out."}
                trailing={pub ? formatPrice(pub.price) : undefined}
              />
            );
          })}
        </RowList>
      </Screen>
    </main>
  );
}
