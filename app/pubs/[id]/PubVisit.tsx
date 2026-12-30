import { Map, MapPin, Plus } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import VenueImage from "@/components/media/VenueImage";
import PlanDoorLink from "@/components/plan/PlanDoorLink";
import MeetHereTonight from "@/components/pubs/MeetHereTonight";
import { Button } from "@/components/ui/button";
import Kicker from "@/components/ui/kicker";
import Screen from "@/components/ui/screen";
import { ICON_SIZE } from "@/lib/iconScale";
import { venueAreaLabel } from "@/lib/venueDisplay";
import type { Venue } from "@/lib/venues";

function PubCover({ venue }: { venue: Venue }) {
  return (
    <header className="pubCover">
      <div className="pubCover__frame">
        <VenueImage
          sources={[{ url: venue.imageUrl, provenance: "chain" }]} alt={`Photo of ${venue.name}`}
          fill frame="cover" credit="icon" className="venueImage--header"
          venueName={venue.name} venueArea={venueAreaLabel(venue)}
          sizes="(max-width: 703px) 100vw, (max-width: 1023px) 360px, 550px"
          maxWidth={1080} priority
        />
        <div className="pubCover__caption">
          <Kicker><MapPin aria-hidden="true" size={ICON_SIZE.inline} /> {venueAreaLabel(venue)}</Kicker>
          <h1 id="pub-title">{venue.name}</h1>
        </div>
      </div>
      {venue.address ? <p>{venue.address}</p> : null}
    </header>
  );
}

export default function PubVisit({ venue, mapHref, planHref, price, dogPolicy, children }: {
  venue: Venue;
  mapHref: Route;
  planHref: Route | null;
  price: ReactNode;
  dogPolicy: ReactNode;
  children: ReactNode;
}) {
  const map = (
    <div className="pubPage__map" data-primary-action={planHref ? undefined : ""}>
      <Button asChild size="large" variant={planHref ? "secondary" : "primary"}>
        <Link<string> data-pub-action="map" href={mapHref} prefetch={false}>
          {planHref ? <Map aria-hidden="true" size={ICON_SIZE.control} /> : null}
          <span className="pubPage__mapDefault">{planHref ? "Open map" : "Open on the map"}</span>
          <span className="pubPage__mapNamed">See {venue.name} on the map</span>
        </Link>
      </Button>
    </div>
  );
  if (!planHref) {
    return (
      <>
        <Screen as="section" kicker={venueAreaLabel(venue)} title={venue.name} titleId="pub-title"
          answer={<div className="pubPage__answer">{dogPolicy}{price}{children}</div>} />
        <div className="pubPage__doors">
          <nav className="pubPage__visit" aria-label="Visit this pub">{map}</nav>
        </div>
      </>
    );
  }
  return (
    <>
      <PubCover venue={venue} />
      <div className="pubPage__answer">
        <div className="pubVisit__invite">
          {price}
          <MeetHereTonight
            pub={{ venueId: venue.id, name: venue.name, address: venue.address, imageUrl: venue.imageUrl }}
            openingHours={venue.openingHours} planHref={planHref}
          />
        </div>
        <nav className="pubPage__visit" aria-label="Visit this pub">
          {map}
          <Button asChild size="large" variant="secondary">
            <PlanDoorLink data-pub-action="plan" href={planHref}>
              <Plus aria-hidden="true" size={ICON_SIZE.control} /> Add to plan
            </PlanDoorLink>
          </Button>
        </nav>
        <div className="pubVisit__details">{children}{dogPolicy}</div>
      </div>
    </>
  );
}
