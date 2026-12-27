import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { MusicHallMenuNote } from "@/components/drinks/MusicHallMenuNote";
import DataCreditsLink from "@/components/legal/DataCreditsLink";
import SiteNav from "@/components/nav/SiteNav";
import WarmMapWhenIdle from "@/components/nav/WarmMapWhenIdle";
import { PubOffers } from "@/components/offers/OfferWindow";
import PubMapClickScript from "@/components/pubs/PubMapClickScript";
import Screen from "@/components/ui/screen";
import { untimedBranchOffers } from "@/lib/branchSpecialOffers";
import { formatSelectionHint } from "@/lib/mapSelectionHistory";
import { publishedOffers } from "@/lib/publishedOffers";
import { musicHall, reviewedBaseClub } from "@/lib/ukBaseClubs";
import type { UkBasePub } from "@/lib/ukBasePubs";
import { ukPriceBundleRowsFor } from "@/lib/ukPriceBundle.server";
import { venueShareMapUrl } from "@/lib/venueMapUrl";
import { DrinkPricesSection } from "./DrinkPricesSection";

export function clubMetadata(pub: UkBasePub, canonical: string): Metadata {
  const title = pub.name;
  const description = `${title} in Brighton. Check drink offers and find the club on the map.`;
  return {
    title, description, alternates: { canonical },
    openGraph: { title, description, type: "website", url: canonical },
    twitter: { card: "summary", title, description },
    robots: { index: false, follow: true },
  };
}

export async function renderClub(pub: UkBasePub) {
  const club = reviewedBaseClub(pub.id);
  if (!club) notFound();
  const mapHref = venueShareMapUrl(pub.id, formatSelectionHint(pub.lat, pub.lng));
  const prices = pub.id === musicHall.id ? await ukPriceBundleRowsFor(pub.id) : null;
  const schedule = publishedOffers.find((offer) => offer.venueId === pub.id);
  return (
    <main id="main" className="pubPage">
      <SiteNav active="pubs" />
      <PubMapClickScript />
      <WarmMapWhenIdle href={mapHref} />
      <div className="pubPage__inner">
        <Screen
          as="section"
          kicker="Club · Brighton"
          title={pub.name}
          titleId="club-title"
          answer={<div className="pubPage__answer">
            <p>{club.shortAddress}</p>
            <ul className="pubPage__facts" aria-label="At a glance">
              {prices?.rows.length ? <li><a href="#pub-drinks-title">Drink prices</a></li> : null}
              {"weekly" in club && <>
                <li><a href={club.weekly} target="_blank" rel="noopener noreferrer">Weekly deals</a></li>
                <li><a href={club.students} target="_blank" rel="noopener noreferrer">Student deals</a></li>
              </>}
              <li><a href={club.website} target="_blank" rel="noopener noreferrer">Website</a></li>
            </ul>
          </div>}
          primary={<Link<string> data-pub-action="map" href={mapHref} prefetch={false}>Open on the map</Link>}
        />
        {prices && <>
          <p className="pubPage__note"><MusicHallMenuNote /></p>
          <DrinkPricesSection prices={prices} hasPriceRecord />
        </>}
        <Suspense fallback={null}>
          <PubOffers key={pub.id} pub={schedule} branch={untimedBranchOffers(pub.id)} />
        </Suspense>
        <p className="pubPage__note">
          Location from OpenStreetMap contributors. <DataCreditsLink className="pubPage__more" />
        </p>
      </div>
    </main>
  );
}
