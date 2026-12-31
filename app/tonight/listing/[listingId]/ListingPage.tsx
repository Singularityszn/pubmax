import Link from "next/link";
import type { Route } from "next";
import StartPlanLink from "@/components/plan/StartPlanLink";
import { Button } from "@/components/ui/button";
import { PintPriceBadge } from "@/components/PriceBadge";
import { FootballDataCredit } from "@/components/out/FootballDataCredit";
import LandingPhoto from "@/components/landing/LandingPhoto";
import { landingPhotoFor } from "@/lib/landingImagery";
import { venueMapUrl } from "@/lib/venueMapUrl";
import { venueNightArea } from "@/lib/planDestinationCity";
import { vibesListingDisplayTitle } from "@/lib/vibesListingPresentation";
import type { loadVibesListing } from "@/lib/vibesListing.server";
import ListingActions, { ListingToolbar } from "./ListingActions";
import ListingCover from "./ListingCover";
import type { PublicVibesDate } from "@/lib/publicVibesDates.server";
import type { NearbyPub } from "@/lib/vibesMeetings";
import { vibesListingHref } from "@/lib/vibesHref";
import ListingImport from "./ListingImport";
import ListingPlan from "./ListingPlan";
import ListingMap from "./ListingMap";
import ListingPintBefore from "./ListingPintBefore";
import "./listing.css";

type Listing = NonNullable<Awaited<ReturnType<typeof loadVibesListing>>>;

export default function ListingPage({ listing, event, pubs = [], imports }: { listing: Listing; event?: PublicVibesDate; pubs?: NearbyPub[]; imports?: PublicVibesDate[] }) {
  const { row, venue, source, dateLine, pintBefore, occurrence } = listing;
  const planEvent = event ?? listing.meeting?.event;
  const sourceHref = event ? event.sourceUrl : source.href;
  const href = event ? new URL(event.url).pathname : vibesListingHref({ listingId: row.id, startsAt: row.startsAt, startsDate: row.startsDate })!;
  if (imports) return <main className="listingPage">
    <ListingImport dates={imports} />
    <Link<string> href={href as Route} prefetch={false}>Back to the event</Link>
  </main>;
  const mapHref = venue ? venueMapUrl(venue.id) : null;
  const photo = landingPhotoFor({ venueId: venue?.id });
  const displayTitle = vibesListingDisplayTitle(row.title, row.startsAt ?? row.startsDate);
  return <main className="listingPage" aria-labelledby="listing-title">
    <ListingToolbar title={row.title} href={href} />
    <header className="listingHead">
      {photo.scope === "pub" ? <div className="listingCover"><LandingPhoto resolved={photo} sizes="(max-width: 768px) 100vw, 640px" priority /></div>
        : <ListingCover name={venue?.name ?? row.placeName} imageUrl={venue?.imageUrl} />}
      <div className="listingSummary">
        <h1 id="listing-title">{displayTitle}</h1>
        <p className="listingDate">{dateLine}</p>
      </div>
    </header>
    <ListingActions href={href} occurrence={occurrence} sourceHref={sourceHref} canPlan={Boolean(planEvent)} />
    {planEvent && <ListingPlan showBookingNote={!occurrence} key={planEvent.id + planEvent.startsAt} event={planEvent} area={venueNightArea(venue ?? undefined, "london")}
      pubs={listing.meeting?.pubs ?? pubs} renderedAt={listing.renderedAt} />}
    <section className="listingBlock" aria-labelledby="listing-where">
      <h2 id="listing-where">Where</h2>
      <h3>{venue ? <Link<string> href={`/pubs/${encodeURIComponent(venue.id)}` as Route} prefetch={false}>{venue.name}</Link> : row.placeName}</h3>
      <div className="listingAddress">{venue?.address ? <span>{venue.address}</span> : null}
        {venue?.price != null ? <span className="listingPint">Pint from <PintPriceBadge priceGbp={venue.price} venueId={venue.id} place={venue} /></span> : <span>No pint price</span>}
      </div>
      {mapHref && venue ? <ListingMap href={mapHref} lat={venue.lat} lng={venue.lng} price={venue.price} venueId={venue.id} />
        : <p className="listingMuted">This place isn’t on our map.</p>}
      {venue && !planEvent ? <Button asChild variant="secondary" className="listingPlan"><StartPlanLink stops={[{ id: venue.id, name: venue.name }]}>Plan a night here</StartPlanLink></Button> : null}
    </section>
    {row.detail ? <section className="listingBlock" aria-labelledby="listing-about"><h2 id="listing-about">About this night</h2><p>{row.detail}</p></section> : null}
    {!planEvent && pintBefore ? <ListingPintBefore pintBefore={pintBefore} startsAt={row.startsAt} renderedAt={listing.renderedAt} /> : null}
    <div className="listingBlock">
      <Link<string> href={(href + (href.includes("?") ? "&" : "?") + "import=1") as Route} prefetch={false}>
        Add an event link
      </Link>
    </div>
    <footer className="listingBlock listingSource">
      {!venue && <Link href="/feedback" prefetch={false}>Report a problem</Link>}
      <p>Listed by {sourceHref ? <a href={sourceHref} target="_blank" rel="noopener noreferrer">{source.label}</a> : source.label} · {new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", year: "numeric" }).format(new Date(row.observedAt))}</p>
      {row.confidence === "derived" ? <p>This screening isn&rsquo;t confirmed. Check with the pub before you go.</p> : null}
      {row.kind === "sport" ? <FootballDataCredit rowId={row.id} /> : null}
    </footer>
  </main>;
}
