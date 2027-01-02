import GuidePubClicks from "@/components/guides/GuidePubClicks";
import type { Route } from "next";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";

import SiteNav from "@/components/nav/SiteNav";
import CheapestAnswerText from "@/components/seo/CheapestAnswerText";
import JsonLd from "@/components/seo/JsonLd";
import { RowList, RowListItem } from "@/components/ui/row-list";
import Screen from "@/components/ui/screen";
import LandmarkHeroPhoto from "@/components/LandmarkHeroPhoto";
import { infoPageMetadata } from "@/lib/infoPageMetadata";
import { landmarkPubs } from "@/lib/landmarkPubs.server";
import { landmarkById, landmarks, nearestStoryPubs } from "@/lib/landmarks";
import {
  STORY_PUBS_DISTANCE_CAVEAT,
  STORY_PUBS_NEARBY_HEADING,
} from "@/lib/landmarkVenueProximity";
import { formatLogNearbyDistance } from "@/lib/mapLogIntent";
import { pricedLandingJsonLd } from "@/lib/pricedLanding";
import { stationsByDistance, stationSlug } from "@/lib/stationPages";
import { stationDisplayName } from "@/lib/stationSearch";
import { loadGroupedVenues } from "@/lib/venueDataset";
import { formatPrice } from "@/lib/venues";
import { walkMinutesFromKm } from "@/lib/walkMinutes";
import { median } from "@/lib/zones";

import "./landmark.css";

type PageProps = { params: Promise<{ id: string }> };

// THIS DOCUMENT IS PRERENDERED (task vercel-f2-seo-cdn, recorded in proxy.ts
// beside CDN_CACHED_DOCUMENT_ROUTES): it drops the per-request CSP nonce so the
// Vercel CDN can hold it. It renders only bundled data and reads no cookie, no
// header and no search param. `__tests__/cdnCachedDocuments.test.ts` holds
// both rules.
export const dynamic = "force-static";
// The data changes only on a deploy, so an hour is the same quiet ceiling
// `/map` takes: it bounds how long a stale copy can outlive a change nobody
// redeployed for.
export const revalidate = 3600;
// Without the list, the first reader after a deploy waits while the server
// reads every price.
export const dynamicParams = false;

export function generateStaticParams(): Array<{ id: string }> {
  return landmarks.map(({ id }) => ({ id }));
}

function startCrawlHref(pubIds: string[]): Route {
  const params = new URLSearchParams();
  params.set("mode", "build");
  params.set("pubs", pubIds.join(","));
  return `/map?${params.toString()}`;
}

// Google cuts a title near 60 characters, and the layout adds " | PUBMAXX".
const TITLE_ROOM = 60 - " | PUBMAXX".length;
const NEAR_STATIONS = 3;
const OLDER_PRICE = " Check this older price at the bar.";

const guideFor = cache(async (id: string) => {
  const landmark = landmarkById(id);
  return landmark ? { landmark, ...await landmarkPubs(landmark) } : null;
});

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { id } = await params;
  const guide = await guideFor(id);
  if (!guide) return { title: "Landmark", robots: { index: false, follow: false } };
  const { landmark, place, cheapest, lead, total, km } = guide;
  const plain = `Pubs near ${place}`;
  const priced = lead && !lead.stale ? `${plain} - pints from ${formatPrice(lead.price)}` : plain;
  const description = cheapest
    ? `${cheapest.text}${lead?.stale ? OLDER_PRICE : ""} See ${total === 1 ? "1 pub" : `${total} pubs`} within ${km} km, nearest first.`
    : landmark.history.slice(0, 155);
  return infoPageMetadata(`/landmark/${landmark.id}`, priced.length <= TITLE_ROOM ? priced : plain, description);
}

export default async function LandmarkPage({ params }: PageProps) {
  const { id } = await params;
  const guide = await guideFor(id);
  if (!guide) notFound();
  const { landmark, place, km, total, pubs, lead, cheapest } = guide;

  const venues = await loadGroupedVenues();
  const storyPubs = nearestStoryPubs(landmark, venues, 5);
  const crawlIds = storyPubs.map((row) => row.venue.id).slice(0, 3);
  const mapHref: Route = `/map?landmark=${encodeURIComponent(landmark.id)}`;
  const title = `Pubs near ${place}`;
  const [lng, lat] = landmark.coordinates;
  const near = stationsByDistance({ name: landmark.id, lat, lng }).slice(0, NEAR_STATIONS);
  const nearest = pubs[0];
  const typical = median(pubs.map(({ price }) => price));
  const faq = cheapest && nearest ? [
    {
      question: `What is the nearest pub to ${place} with a pint price?`,
      answer: `${nearest.venue.name}, about ${walkMinutesFromKm(nearest.distanceMetres / 1000)} min on foot. A pint is ${formatPrice(nearest.price)}.`,
    },
    { question: `What is the cheapest pint near ${place}?`, answer: cheapest.text },
    ...(typical === null || pubs.length < 3 ? [] : [{
      question: `How much is a pint near ${place}?`,
      answer: `The middle price is ${formatPrice(typical)}, from the ${pubs.length} nearest pubs with a price.`,
    }]),
  ] : [];

  return (
    <main id="main" className="landmarkChapterPage" data-pub-guide="">
      <GuidePubClicks />
      {pubs.length > 0 ? <JsonLd data={pricedLandingJsonLd({
        breadcrumb: [
          { name: "PUBMAXX", path: "/" },
          { name: "London guides", path: "/guides" },
          { name: title, path: `/landmark/${landmark.id}` },
        ],
        listName: title,
        rows: pubs.map(({ venue, evidence }, index) => ({
          rank: index + 1,
          venueId: venue.id,
          venueName: venue.name,
          observedAt: evidence?.observedAt,
          ...("latitude" in venue
            ? { latitude: venue.latitude, longitude: venue.longitude, branchAddress: venue.address?.trim() || undefined }
            : { latitude: venue.lat, longitude: venue.lng }),
        })),
        faq,
      })} /> : null}
      <SiteNav />
      <Screen
        kicker="London landmark"
        title={title}
        lede={cheapest ? <><CheapestAnswerText answer={cheapest} />{lead?.stale ? OLDER_PRICE : null}</> : undefined}
        primary={crawlIds.length > 0 ? <a href={startCrawlHref(crawlIds)}>Plan a night</a> : <a href={mapHref}>Open on the map</a>}
        secondary={crawlIds.length > 0 ? <a href={mapHref}>Open on the map</a> : undefined}
      >
      <div className="landmarkChapterContent">
      {landmark.image ? (
        <LandmarkHeroPhoto
          key={landmark.id}
          image={landmark.image}
          name={landmark.name}
          className="landmarkChapterPhoto"
          loading="eager"
        />
      ) : null}

      {pubs.length > 0 ? (
        <section className="landmarkChapterSection" aria-labelledby="landmarkPubsHeading">
          <h2 id="landmarkPubsHeading" className="landmarkChapterSectionTitle">
            Nearest first
          </h2>
          <p className="landmarkChapterCaveat">
            {total > pubs.length ? `The ${pubs.length} nearest of ${total} pubs` : `${total} ${total === 1 ? "pub" : "pubs"}`} with a pint price within {km} km. {STORY_PUBS_DISTANCE_CAVEAT}
          </p>
          <RowList label={title}>
            {pubs.map(({ venue, price, distanceMetres, evidence }) => (
              <RowListItem
                key={venue.id}
                href={`/pubs/${encodeURIComponent(venue.id)}` as Route}
                title={venue.name}
                meta={`${walkMinutesFromKm(distanceMetres / 1000)} min · ${formatLogNearbyDistance(distanceMetres / 1000)}${evidence?.drinkLabel ? ` · ${evidence.drinkLabel}` : ""}`}
                trailing={formatPrice(price)}
              />
            ))}
          </RowList>
        </section>
      ) : null}

      <section className="landmarkChapterSection" aria-labelledby="landmarkHistoryHeading">
        <h2 id="landmarkHistoryHeading" className="landmarkChapterSectionTitle">About {place}</h2>
        <p className="landmarkChapterHistory">{landmark.history}</p>
      </section>

      {storyPubs.length > 0 ? (
        <section className="landmarkChapterSection" aria-labelledby="landmarkNearbyHeading">
          <h2 id="landmarkNearbyHeading" className="landmarkChapterSectionTitle">
            {STORY_PUBS_NEARBY_HEADING}
          </h2>
          <ul className="landmarkChapterPubList">
            {storyPubs.map(({ venue, km: away }) => (
              <li key={venue.id}>
                <Link<string> prefetch={false} href={`/pubs/${encodeURIComponent(venue.id)}` as Route}>
                  <span>{venue.name}</span>
                  <span className="landmarkChapterPubDist">{formatLogNearbyDistance(away)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <nav className="landmarkChapterFoot" aria-label="More pubs nearby">
        {near.map(({ station }) => (
          <Link<string> key={station.name} prefetch={false} href={`/stations/${stationSlug(station.name)}` as Route}>
            Pubs near {stationDisplayName(station.name)}
          </Link>
        ))}
        <Link href="/crawls">See pub routes</Link>
      </nav>
      </div>
      </Screen>
    </main>
  );
}
