import type { Metadata } from "next";

import {
  areaPlacePhoto,
  londonPlacePhoto,
  pubPlacePhoto,
  type PlacePhoto,
} from "@/components/listing/placePhotoRules";
import { venueCheapestPintObservedAt } from "@/lib/drinks";
import { loadHistoricPubs } from "@/lib/historic";
import { hypedPubPriceIndex, hypedPubsForPage } from "@/lib/hypedPubs";
import { loadHypedPubs } from "@/lib/hypedPubs.server";
import { loadMapSelectableVenueIds } from "@/lib/mapEagerVenueIndex.server";
import { loadLondonPintRanking } from "@/lib/londonPintRanking.server";
import { LONDON_NIGHT_AREA_SLUGS } from "@/lib/nightAreaSlugs";
import { buildQuietPint, isQuietPintWindow, quietPintPriceEvidence, quietPintRankingPrices } from "@/lib/quietPint";
import { loadTodayOutAnswer, loadTodayWhatsOnAnswer } from "@/lib/todayListings.server";
import { TONIGHT_CHEAP_PINTS_LIMIT } from "@/lib/tonightCheapPints";
import { getPricedVenues } from "@/lib/venuePriceIndex";
import { loadTonightOperatorFacts } from "@/lib/tonightOperatorFacts.server";
import { tonightNightAreas } from "@/lib/tonightNightAreas.server";
import SocialAccountGate from "@/components/social/SocialAccountGate";
import { sendsSocialPage } from "@/lib/socialAccountState";
import { readSocialAccountState } from "@/lib/socialAccountState.server";
import { safeSocialReturnTo } from "@/lib/accountClaimReturnTo";
import TonightClient from "./TonightClient";
import { initialTonightOutAnswer } from "./initialOutAnswer";

// The server composes the listing answer through the same readers as Today.
// The browser revalidates it through the shared map and Out API readers. Tonight
// needs an account with a handle, so the document is private and unindexed.
export const metadata: Metadata = {
  title: "Tonight in London",
  description: "Check sourced London pub listings for tonight on PUBMAXX, with map links when available.",
  alternates: { canonical: "/tonight" },
  robots: { index: false, follow: false },
  openGraph: {
    title: "Tonight in London",
    description: "Join your friends on PUBMAXX tonight.",
    type: "website",
    url: "/tonight",
    images: [{ url: "/tonight/opengraph-image", width: 1200, height: 630, alt: "Tonight in London on PUBMAXX" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Tonight in London",
    description: "Join your friends on PUBMAXX tonight.",
    images: ["/tonight/opengraph-image"],
  },
};

export const runtime = "nodejs";

// The photographs this page may show, resolved here so neither photograph
// table reaches the browser (components/listing/placePhotoRules.ts). A pub's own
// photograph is kept only for a pub this page recommends, matched by venue id.
// The area photographs are every Night Area we hold one of, because the area
// the reader is in is only known after load; London's stands for the page
// when no area is known.
function tonightPhotos(hypedVenueIds: readonly (string | null)[]): {
  pubPhotos: Record<string, PlacePhoto>;
  areaPhotos: Record<string, PlacePhoto>;
  londonPhoto: PlacePhoto | null;
} {
  const pubPhotos: Record<string, PlacePhoto> = {};
  for (const venueId of hypedVenueIds) {
    const photo = venueId ? pubPlacePhoto(venueId) : null;
    if (venueId && photo) pubPhotos[venueId] = photo;
  }
  const areaPhotos: Record<string, PlacePhoto> = {};
  for (const slug of LONDON_NIGHT_AREA_SLUGS) {
    const photo = areaPlacePhoto(slug);
    if (photo) areaPhotos[slug] = photo;
  }
  return { pubPhotos, areaPhotos, londonPhoto: londonPlacePhoto() };
}

export default async function TonightPage({ searchParams }: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
} = {}) {
  const incoming = await searchParams;
  const query = new URLSearchParams();
  for (const key of ["day", "occasion", "mode"]) {
    const value = incoming?.[key];
    if (typeof value !== "string") continue;
    const candidate = new URLSearchParams({ [key]: value });
    if (safeSocialReturnTo(`/tonight?${candidate}`)) query.set(key, value);
  }
  const returnTo = query.size ? `/tonight?${query}` : "/tonight";
  const account = await readSocialAccountState();
  if (!sendsSocialPage(account)) return <SocialAccountGate surface="tonight" returnTo={returnTo} server={account} />;
  const now = new Date();
  const softPlansWindow = isQuietPintWindow(now);

  // Same fail-soft compose as /today: heritage-cited candidates joined to
  // verified pint prices. buildQuietPint returns null outside a quiet window
  // or when cited candidates are too few; the card then renders nothing.
  const [
    pricedVenues,
    historicPubs,
    mapSelectableVenueIds,
    hyped,
    whatsOn,
    out,
    operatorFacts,
    cheapPints,
  ] =
    await Promise.all([
      getPricedVenues().catch(() => []),
      loadHistoricPubs(),
      loadMapSelectableVenueIds(),
      // The pubs Londoners keep recommending. Read here rather than in the browser,
      // so the rows cost the reader no request and the route's byte ceiling is
      // untouched.
      loadHypedPubs(),
      loadTodayWhatsOnAnswer(now.getTime(), { pubOnly: true, limit: 60 }),
      loadTodayOutAnswer(now.getTime()),
      // What the pubs themselves published for tonight (operator facts). Read
      // here so the block costs the reader no request; it never joins the
      // listings and never leads (TonightFromThePubs).
      loadTonightOperatorFacts(now.getTime()),
      loadLondonPintRanking(TONIGHT_CHEAP_PINTS_LIMIT),
    ]);
  const priceById = new Map<string, number>();
  for (const venue of pricedVenues) {
    if (typeof venue.cheapestPrice === "number") priceById.set(venue.id, venue.cheapestPrice);
  }
  const quietPint = buildQuietPint({
    candidates: historicPubs.flatMap((pub) =>
      pub.venueId
        ? [
            {
              venueId: pub.venueId,
              name: pub.name,
              slug: pub.slug,
              hook: pub.hook,
              facts: pub.facts,
              era: pub.era,
              dateLabel: pub.dateLabel,
              listed: pub.listed,
            },
          ]
        : [],
    ),
    priceById,
    priceEvidenceById: quietPintPriceEvidence(pricedVenues),
    rankingPriceById: quietPintRankingPrices(pricedVenues),
    now,
  });

  // Fresh rows only, measured on this render's clock, each carrying the
  // cheapest pint we list there off the same dataset as the cheap pints.
  const hypedPubs = hypedPubsForPage(hyped.rows, {
    now,
    prices: hypedPubPriceIndex(
      pricedVenues.map((venue) => ({
        id: venue.id,
        cheapestPrice: venue.cheapestPrice,
        observedAt: venueCheapestPintObservedAt(venue),
      })),
    ),
  });

  const page = (
    <TonightClient
      nightAreas={tonightNightAreas()}
      initialListings={{
        whatsOn,
        out: initialTonightOutAnswer(out, now.getTime()),
        renderedAt: now.getTime(),
      }}
      quietPint={quietPint}
      softPlansWindow={softPlansWindow}
      mapSelectableVenueIds={
        mapSelectableVenueIds ? [...mapSelectableVenueIds] : null
      }
      hypedPubs={hypedPubs}
      operatorFacts={operatorFacts}
      photos={tonightPhotos(hypedPubs.map((row) => row.venueId))}
      cheapPints={cheapPints}
    />
  );
  return <SocialAccountGate surface="tonight" returnTo={returnTo} server={account}>{page}</SocialAccountGate>;
}
