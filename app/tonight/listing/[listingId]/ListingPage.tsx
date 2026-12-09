import Link from "next/link";
import type { Route } from "next";
import { PintPriceBadge } from "@/components/PriceBadge";
import { FootballDataCredit } from "@/components/out/FootballDataCredit";
import LandingPhoto from "@/components/landing/LandingPhoto";
import { landingPhotoFor } from "@/lib/landingImagery";
import { venueMapUrl } from "@/lib/venueMapUrl";
import { vibesListingDisplayTitle } from "@/lib/vibesListingPresentation";
import { listingOccurrence } from "@/lib/listingRsvp";
import type { loadVibesListing } from "@/lib/vibesListing.server";
import ListingActions, { ListingToolbar } from "./ListingActions";
import ListingCover from "./ListingCover";
import ListingMap from "./ListingMap";
import "./listing.css";

type Listing = NonNullable<Awaited<ReturnType<typeof loadVibesListing>>>;

export default function ListingPage({ listing }: { listing: Listing }) {
  const { row, venue, source, dateLine, pintBefore } = listing;
  const mapHref = venue ? venueMapUrl(venue.id) : null;
  const photo = landingPhotoFor({ venueId: venue?.id });
  const displayTitle = vibesListingDisplayTitle(row.title, row.startsAt ?? row.startsDate);
  return <main className="listingPage" aria-labelledby="listing-title">
    <ListingToolbar title={row.title} />
    {photo.scope === "pub" ? <div className="listingCover"><LandingPhoto resolved={photo} sizes="(max-width: 768px) 100vw, 640px" priority /></div>
      : <ListingCover name={venue?.name ?? row.placeName} imageUrl={venue?.imageUrl} />}
    <header className="listingHead">
      <h1 id="listing-title">{displayTitle}</h1>
      <p className="listingDate">{dateLine}</p>
    </header>
    <ListingActions title={row.title} occurrence={listingOccurrence(row)} sourceHref={source.href} pubHref={venue ? `/pubs/${encodeURIComponent(venue.id)}` as Route : null} />
    <section className="listingBlock" aria-labelledby="listing-where">
      <h2 id="listing-where">Where</h2>
      <h3>{venue?.name ?? row.placeName}</h3>
      <div className="listingAddress">{venue?.address ? <span>{venue.address}</span> : null}
        {venue?.price != null ? <span className="listingPint">Pint from <PintPriceBadge priceGbp={venue.price} venueId={venue.id} /></span> : <span>No pint price listed</span>}
      </div>
      {mapHref && venue ? <ListingMap href={mapHref} lat={venue.lat} lng={venue.lng} price={venue.price} venueId={venue.id} />
        : <p className="listingMuted">This place is not matched to a pub on our map.</p>}
    </section>
    {row.detail ? <section className="listingBlock" aria-labelledby="listing-about"><h2 id="listing-about">About this night</h2><p>{row.detail}</p></section> : null}
    {pintBefore ? <section className="listingBlock" aria-labelledby="listing-pint-before">
      <h2 id="listing-pint-before">A pint before</h2>
      <Link<string> className="listingBefore pressable" href={venueMapUrl(pintBefore.venueId)} prefetch={false}>
        <span><b>{pintBefore.name}</b><span className="listingMuted">{pintBefore.walkMinutes} min walk</span></span>
        <PintPriceBadge priceGbp={pintBefore.priceGbp} venueId={pintBefore.venueId} />
      </Link>
    </section> : null}
    <footer className="listingBlock listingSource">
      <p>Listed by {source.href ? <a href={source.href} target="_blank" rel="noopener noreferrer">{source.label}</a> : source.label} · {new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", year: "numeric" }).format(new Date(row.observedAt))}</p>
      {row.confidence === "derived" ? <p>This screening is inferred. Check with the pub before you go.</p> : null}
      {row.kind === "sport" ? <FootballDataCredit rowId={row.id} /> : null}
    </footer>
  </main>;
}
