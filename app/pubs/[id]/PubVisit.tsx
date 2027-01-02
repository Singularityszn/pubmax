import { Map, MapPin, Navigation, Plus } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import VenueImage from "@/components/media/VenueImage";
import NavPendingIndicator from "@/components/nav/NavPendingIndicator";
import PlanDoorLink from "@/components/plan/PlanDoorLink";
import MeetHereTonight from "@/components/pubs/MeetHereTonight";
import { Button } from "@/components/ui/button";
import Kicker from "@/components/ui/kicker";
import Screen from "@/components/ui/screen";
import { ICON_SIZE } from "@/lib/iconScale";
import { venueAreaLabel } from "@/lib/venueDisplay";
import type { Venue } from "@/lib/venues";

function PubCover({ venue, area }: { venue: Venue; area: string }) {
  return (
    <header className="pubCover">
      <div className="pubCover__frame">
        <VenueImage
          sources={[{ url: venue.imageUrl, provenance: "chain" }]} alt={`Photo of ${venue.name}`}
          fill frame="cover" credit="icon" className="venueImage--header"
          venueName={venue.name} venueArea={area}
          sizes="(width < 44rem) 72px, (width < 64rem) 360px, 550px"
          maxWidth={1080} priority
        />
        <div className="pubCover__caption">
          {area ? <Kicker><MapPin aria-hidden="true" size={ICON_SIZE.inline} /> {area}</Kicker> : null}
          <h1 id="pub-title">{venue.name}</h1>
        </div>
      </div>
      {venue.address ? <p>{venue.address}</p> : null}
    </header>
  );
}

/** `directionsHref` takes the place of "Add to plan" where the planner has no city pub list for this pub. */
export default function PubVisit({ venue, area = venueAreaLabel(venue), mapHref, planHref, directionsHref, price, dogPolicy, children }: {
  venue: Venue;
  area?: string;
  mapHref: Route;
  planHref: Route | null;
  directionsHref?: string;
  price: ReactNode;
  dogPolicy: ReactNode;
  children: ReactNode;
}) {
  const map = (
    <div className="pubPage__map" data-primary-action={planHref ? undefined : ""}>
      <Button asChild size="large" variant={planHref ? "secondary" : "primary"}>
        <Link<string> className="navPendingLink" data-pub-action="map" href={mapHref} prefetch={false}>
          {planHref ? <Map aria-hidden="true" size={ICON_SIZE.control} /> : null}
          <span className="pubPage__mapDefault">{planHref ? "Open map" : "Open on the map"}</span>
          <span className="pubPage__mapNamed">See {venue.name} on the map</span>
          <NavPendingIndicator announce={false} />
        </Link>
      </Button>
    </div>
  );
  if (!planHref) {
    return (
      <>
        <Screen as="section" kicker={area || undefined} title={venue.name} titleId="pub-title"
          answer={<div className="pubPage__answer">{dogPolicy}{price}{children}</div>} />
        <div className="pubPage__doors">
          <nav className="pubPage__visit" aria-label="Visit this pub">{map}</nav>
        </div>
      </>
    );
  }
  return (
    <>
      <PubCover venue={venue} area={area} />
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
            {directionsHref ? (
              <a data-pub-action="directions" href={directionsHref} target="_blank" rel="noopener noreferrer">
                <Navigation aria-hidden="true" size={ICON_SIZE.control} /> Directions
              </a>
            ) : (
              <PlanDoorLink data-pub-action="plan" href={planHref}>
                <Plus aria-hidden="true" size={ICON_SIZE.control} /> Add to plan
              </PlanDoorLink>
            )}
          </Button>
        </nav>
        <div className="pubVisit__details">{children}{dogPolicy}</div>
      </div>
    </>
  );
}
