import Link from "next/link";
import type { Route } from "next";
import StartPlanLink from "@/components/plan/StartPlanLink";
import { Button } from "@/components/ui/button";
import { PintPriceBadge } from "@/components/PriceBadge";
import { FootballDataCredit } from "@/components/out/FootballDataCredit";
import LandingPhoto from "@/components/landing/LandingPhoto";
import { landingPhotoFor } from "@/lib/landingImagery";
import { venueMapUrl } from "@/lib/venueMapUrl";
import { vibesListingDisplayTitle } from "@/lib/vibesListingPresentation";
import type { loadVibesListing } from "@/lib/vibesListing.server";
import ListingActions, { ListingToolbar } from "./ListingActions";
import ListingCover from "./ListingCover";
import ListingMap from "./ListingMap";
import ListingPintBefore from "./ListingPintBefore";
import "./listing.css";

type Listing = NonNullable<Awaited<ReturnType<typeof loadVibesListing>>>;

export default function ListingPage({ listing }: { listing: Listing }) {
  const { row, venue, source, dateLine, pintBefore, occurrence } = listing;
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
    <ListingActions title={row.title} occurrence={occurrence} sourceHref={source.href} pubHref={venue ? `/pubs/${encodeURIComponent(venue.id)}` as Route : null} />
    <section className="listingBlock" aria-labelledby="listing-where">
      <h2 id="listing-where">Where</h2>
      <h3>{venue ? <Link<string> href={`/pubs/${encodeURIComponent(venue.id)}` as Route} prefetch={false}>{venue.name}</Link> : row.placeName}</h3>
      <div className="listingAddress">{venue?.address ? <span>{venue.address}</span> : null}
        {venue?.price != null ? <span className="listingPint">Pint from <PintPriceBadge priceGbp={venue.price} venueId={venue.id} place={venue} /></span> : <span>No pint price listed</span>}
      </div>
      {mapHref && venue ? <ListingMap href={mapHref} lat={venue.lat} lng={venue.lng} price={venue.price} venueId={venue.id} />
        : <p className="listingMuted">This place is not matched to a pub on our map.</p>}
      {venue ? <Button asChild variant="secondary" className="listingPlan"><StartPlanLink stops={[{ id: venue.id, name: venue.name }]}>Plan a night here</StartPlanLink></Button> : null}
    </section>
    {row.detail ? <section className="listingBlock" aria-labelledby="listing-about"><h2 id="listing-about">About this night</h2><p>{row.detail}</p></section> : null}
    {pintBefore ? <ListingPintBefore pintBefore={pintBefore} startsAt={row.startsAt} renderedAt={listing.renderedAt} /> : null}
    <footer className="listingBlock listingSource">
      <p>Listed by {source.href ? <a href={source.href} target="_blank" rel="noopener noreferrer">{source.label}</a> : source.label} · {new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", year: "numeric" }).format(new Date(row.observedAt))}</p>
      {row.confidence === "derived" ? <p>This screening is inferred. Check with the pub before you go.</p> : null}
      {row.kind === "sport" ? <FootballDataCredit rowId={row.id} /> : null}
    </footer>
  </main>;
}
