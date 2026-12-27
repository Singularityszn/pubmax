import GuidePubClicks from "@/components/guides/GuidePubClicks";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import JsonLd from "@/components/seo/JsonLd";
import { pubPlacePhoto } from "@/components/listing/placePhotoRules";
import SiteNav from "@/components/nav/SiteNav";
import PubSignSlot from "@/components/wild/PubSignSlot";
import {
  getHistoricPubBySlug,
  hasOwnHistory,
  loadHistoricPubs,
  type HistoricPub,
} from "@/lib/historic";
import { listedBadge, venueStatusBadge } from "@/lib/historicFilter";
import { haversineMeters } from "@/lib/greatCircle.mjs";
import { venueDirectionsUrl } from "@/lib/venueJourney";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { BRAND_NAME } from "@/lib/brandNaming";
import { lookupCanonicalVenueId } from "@/lib/venueAliases";
import { getPricedVenues, getVenuePriceDataset } from "@/lib/venuePriceIndex";
import { legacyPintPriceObservedAt, namedLegacyPintPriceSource } from "@/lib/legacyPriceEvidence.mjs";
import { londonDayKey } from "@/lib/londonHour";
import { isCurrentVenueRow } from "@/lib/priceRowEligibility.mjs";
import { stableVenueIdFromKey, venueGroupingKey } from "@/lib/venues";
import { readPublishedPubPrice } from "@/lib/publishedPubPrice.server";
import { heldPubPrices } from "@/lib/pubSentPrices.server";
import { signFoundingYear } from "@/lib/wildPubSign";
import HistoricPubDetail from "./HistoricPubDetail";

import "@/components/listing/listing.css";
import "./historic-detail.css";

// Per-pub heritage DETAIL page: /historic/[slug]. The canonical, shareable,
// SEO-first surface for one notable London pub — the FULL cited heritage story.
//
// Provenance-honest by construction: every fact is rendered verbatim with its
// source named and a citation link derived strictly from the record's own
// sourceRef (HistoricPubDetail.tsx). Nothing is invented; the metadata
// description is the pub's own hook, not a fabricated claim. A parallel agent
// owns the colocated opengraph-image, so this file only writes honest metadata
// — it never references the OG asset.
//
// Next 15/16 dynamic route params are async: `params` is a Promise we await.
// generateStaticParams pre-renders one static page per slug for clean SEO.

type PageProps = { params: Promise<{ slug: string }> };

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

// Trim + collapse the hook into a clean meta description, capped for SEO. Never
// invents copy — an empty hook falls back to a neutral, honest sentence.
function metaDescription(pub: HistoricPub): string {
  const hook = pub.hook?.replace(/\s+/g, " ").trim() ?? "";
  // Some records only say "pub in London". Keep the source wording, including
  // "former pub", and identify the place when the full hook still fits.
  const named = `${pub.name} · ${hook}`;
  const lead = hook && named.length <= 155 && !hook.toLowerCase().includes(pub.name.toLowerCase())
    ? named : hook || pub.name;
  if (lead.length > 155) return `${lead.slice(0, 154).trimEnd()}…`;
  if (lead.length >= 100) return lead;

  const details = [venueStatusBadge(pub.venueStatus), listedBadge(pub.listed), pub.dateLabel]
    .filter((label) => label && !lead.toLowerCase().includes(label.toLowerCase()));
  const record = [lead, ...details].join(" · ");
  const guide = pub.borough
    ? `Explore more pubs in ${pub.borough}.`
    : "Explore the historic pubs of London.";
  const summary = `${record}${/[.!?]$/.test(record) ? "" : "."} ${guide}`;
  return summary.length <= 155 ? summary : record.length <= 155 ? record : lead;
}

// Pre-render every notable pub as its own static page (SEO surface).
export async function generateStaticParams(): Promise<{ slug: string }[]> {
  const pubs = await loadHistoricPubs();
  return pubs.map((pub) => ({ slug: pub.slug }));
}

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const pub = getHistoricPubBySlug(slug, await loadHistoricPubs());

  if (!pub) {
    return {
      title: "Historic pub",
      robots: { index: false, follow: false },
    };
  }

  // The layout's template adds the brand to the document title. The share
  // card is not templated, so it keeps the branded form.
  const title = `${pub.name}. Historic London pub`;
  const cardTitle = `${title} | ${BRAND_NAME}`;
  const description = metaDescription(pub);
  const canonical = `/historic/${pub.slug}`;

  return {
    title,
    description,
    alternates: { canonical },
    ...(hasOwnHistory(pub) ? {} : { robots: { index: false, follow: true } }),
    openGraph: {
      title: cardTitle,
      description,
      url: canonical,
      type: "article",
    },
    twitter: { card: "summary_large_image", title: cardTitle, description },
  };
}

const SITE_URL = "https://pubmaxxing.com";

// A citation can describe a pub without identifying it. Only a single
// Wikipedia/Wikidata identity reference is unambiguous enough for sameAs.
// Multiple references stay visible as citations until the record is reconciled.
function historicPubJsonLd(pub: HistoricPub) {
  const identityRefs = Array.from(
    new Set(
      pub.facts
        .filter((fact) => fact.source === "wikipedia" || fact.source === "wikidata")
        .map((fact) => fact.sourceRef)
        .filter((ref): ref is string =>
          typeof ref === "string" &&
          /^https:\/\/(?:en\.wikipedia\.org\/wiki\/[^?#]+|www\.wikidata\.org\/wiki\/Q[1-9]\d*)$/.test(ref),
        ),
    ),
  );
  const page = {
    "@context": "https://schema.org",
    name: pub.name,
    url: `${SITE_URL}/historic/${pub.slug}`,
  };
  // Unreconciled references can combine different pubs. Describe this page
  // without asserting that their descriptions and locations identify one place.
  if (identityRefs.length > 1) return { ...page, "@type": "WebPage" };

  return {
    ...page,
    "@type": "LandmarksOrHistoricalBuildings",
    ...(pub.hook ? { description: pub.hook } : {}),
    ...(pub.borough
      ? {
          address: {
            "@type": "PostalAddress",
            addressLocality: pub.borough,
            addressRegion: "London",
            addressCountry: "GB",
          },
        }
      : {}),
    ...(typeof pub.lat === "number" && typeof pub.lng === "number"
      ? { geo: { "@type": "GeoCoordinates", latitude: pub.lat, longitude: pub.lng } }
      : {}),
    ...(identityRefs.length === 1 ? { sameAs: identityRefs } : {}),
  };
}

// Only a successful read can say that no price has been logged.
async function historicListedPint(pub: HistoricPub) {
  if (!pub.venueId || pub.venueStatus) return undefined;
  const venue = (await getPricedVenues().catch(() => [])).find((row) => row.id === pub.venueId);
  if (!venue || venue.retired) return undefined;
  const { prices, publishedPrice } = await readPublishedPubPrice(venue, await heldPubPrices(venue.id).catch(() => []));
  if (prices.status === "unavailable") return undefined;
  return publishedPrice.publishedPint;
}

async function historicMeetupPub(site: HistoricPub) {
  const canonical = await lookupCanonicalVenueId("venue-1v7nb7p");
  if (canonical.status !== "resolved") return null;
  const dataset = await getVenuePriceDataset().catch(() => null);
  const venue = dataset?.venues.find((row) => row.id === canonical.venueId);
  if (!dataset || !venue || venue.retired || !isPublicRankablePub(venue)) return null;
  if (site.lat == null || site.lng == null || site.venueId === venue.id) return null;
  const end = { lat: venue.latitude, lng: venue.longitude };
  const metres = haversineMeters(site.lat, site.lng, end.lat, end.lng);
  if (!Number.isFinite(metres) || metres > 1_000) return null;

  let evidence: { source: string; observedAt: string } | null = null;
  for (const row of dataset.rows) {
    if (!isCurrentVenueRow(row) || stableVenueIdFromKey(venueGroupingKey(row)) !== venue.id) continue;
    const publisher = namedLegacyPintPriceSource(row);
    const observedAt = legacyPintPriceObservedAt(row);
    if (publisher && observedAt && (!evidence || observedAt > evidence.observedAt)) {
      evidence = { source: publisher.label, observedAt };
    }
  }
  if (!evidence) return null;

  return {
    name: venue.name,
    href: `/pubs/${encodeURIComponent(venue.id)}` as const,
    walkHref: venueDirectionsUrl(end, { lat: site.lat, lng: site.lng }, { mode: "walking" }),
    source: evidence.source,
    observedOn: londonDayKey(new Date(evidence.observedAt)),
  };
}

export default async function HistoricDetailPage({ params }: PageProps) {
  const { slug } = await params;
  const pub = getHistoricPubBySlug(slug, await loadHistoricPubs());
  if (!pub) notFound();
  const isMeetupPilot =
    pub.slug === "the-sir-george-robey" &&
    pub.venueStatus === "demolished";
  const [listedPint, meetupPub] = await Promise.all([
    isMeetupPilot ? undefined : historicListedPint(pub),
    isMeetupPilot ? historicMeetupPub(pub) : null,
  ]);

  return (
    <main id="main" className="hdPage listingShell" data-pub-guide="">
      <GuidePubClicks />
      <JsonLd data={historicPubJsonLd(pub)} />
      <SiteNav active="historic" />

      {/* The wild Sign Foundry: a pub we hold no photograph of gets a sign
          drawn from its name. Nothing renders while the wild switch is off. */}
      {isMeetupPilot || pubPlacePhoto(pub.venueId) ? null : (
        <PubSignSlot
          name={pub.name}
          venueId={pub.venueId}
          listedPint={listedPint}
          foundingYear={signFoundingYear(pub)}
          className="hdSign"
        />
      )}

      <HistoricPubDetail
        pub={pub}
        listedPint={listedPint}
        isMeetupPilot={isMeetupPilot}
        meetupPub={meetupPub}
      />
    </main>
  );
}
