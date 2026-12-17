import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";

import { routePlacePhoto, type PlacePhoto } from "@/components/listing/placePhotoRules";
import { readCrawlStoryBySlug, type DurableStory } from "@/lib/crawlStoryStore";
import EmptyState from "@/components/ui/empty-state";
import { loadGroupedVenues } from "@/lib/venueDataset";
import { formatGbp } from "@/lib/formatGbp";
import CrawlStoryPoster from "./CrawlStoryPoster";

import "./story.css";

// The permalink resolves pub names on the server without sending venueIndex
// to the client. Draft stories must look identical to unknown slugs in both
// the page and its metadata. A failed read must not imply a missing story.

type PageProps = { params: Promise<{ slug: string }> };

// generateMetadata and the page share this read within one request.
const readStory = cache((slug: string) => readCrawlStoryBySlug(slug));

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const result = await readStory(slug);
  if (result.status !== "found") {
    return {
      title: result.status === "absent" ? "Crawl not found" : "Crawl Story",
      robots: { index: false, follow: false },
    };
  }

  const { story } = result;
  const title = story.title;
  const completePrice = story.stops.length > 0 && story.stops.every((stop) => typeof stop.priceGbp === "number");
  const topTag = story.vibeTags[0];
  const cardParams = new URLSearchParams();
  cardParams.set("title", title);
  cardParams.set("stops", String(story.stops.length));
  if (completePrice && story.totalGbp > 0) cardParams.set("total", story.totalGbp.toFixed(2));
  if (topTag) cardParams.set("tag", topTag);
  const cardUrl = `/api/crawl-card?${cardParams.toString()}`;

  const description =
    story.summary ||
    `A London pub crawl. ${story.stops.length} stop${story.stops.length === 1 ? "" : "s"}${
      completePrice && story.totalGbp > 0 ? `, ${formatGbp(story.totalGbp)} a round` : ""
    }.`;

  return {
    title,
    description,
    openGraph: {
      title,
      description,
      type: "article",
      images: [{ url: cardUrl, width: 1200, height: 630, alt: `${title}, a London crawl` }],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [cardUrl],
    },
  };
}

// The story's lead photograph, where one is honest: a photograph of the patch
// EVERY stop is a short walk from (components/listing/placePhotoRules.ts). A stop
// the dataset cannot place could be anywhere, so then there is none.
async function storyPhoto(story: DurableStory): Promise<PlacePhoto | null> {
  if (story.stops.length === 0) return null;
  const venues = await loadGroupedVenues();
  const byId = new Map(venues.map((venue) => [venue.id, venue]));
  const points = story.stops.flatMap((stop) => {
    const venue = byId.get(stop.venueId);
    return venue ? [{ lat: venue.latitude, lng: venue.longitude }] : [];
  });
  return points.length === story.stops.length ? routePlacePhoto(points) : null;
}

export default async function CrawlStoryPage({ params }: PageProps) {
  const { slug } = await params;
  const result = await readStory(slug);
  if (result.status === "unavailable") return (
    <main id="main" className="storyShell">
      <EmptyState pageHeading title="We could not load this crawl" action={<a href={`/crawls/${slug}`}>Try again</a>}>
        Our server could not answer just now. We could not check whether this crawl exists.
      </EmptyState>
      <nav className="storyNav" aria-label="Site navigation">
        <Link href="/crawls">Back to crawls</Link>
      </nav>
    </main>
  );
  if (result.status === "absent") notFound();
  const { story } = result;

  return (
    <main id="main" className="storyShell">
      <nav className="storyNav" aria-label="Site navigation">
        <Link href="/">Home</Link>
        <Link prefetch={false} href="/map">
          Map
        </Link>
        <Link prefetch={false} href="/social?tab=discover">
          Explore
        </Link>
      </nav>

      <CrawlStoryPoster story={story} slug={slug} photo={await storyPhoto(story)} />
    </main>
  );
}
