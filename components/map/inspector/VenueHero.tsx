"use client";

import DogPolicy from "@/components/map/DogPolicy";
import type { DogEvidence } from "@/lib/dogPolicy";
import type { ReactNode } from "react";
import type { Venue } from "@/lib/venues";
import { venueKindLabel, venueKindNoun } from "@/lib/venueKindFilters";
import { venueAreaLabel } from "@/lib/venueDisplay";
import VenueImage from "@/components/media/VenueImage";
import { PubSignFallbackSlot } from "@/components/wild/PubSignSlot";
import { Button } from "@/components/ui/button";
import { LOG_PRICE_DOOR_LABEL } from "@/lib/logPriceDoorLabel";
import VenueDirectionsButton from "./VenueDirectionsButton";
import "./venueHero.css";

/** Keep the image, name and price in place while the interactive tabs load. */
export default function VenueHero({
  onGrabDragStart, onGrabDragMove, onGrabDragEnd,
  venue, actions, communityPhotoUrl, sheetNotices, priceSlotRef, priceFall, onLogPrice, reserveLogSpace, revealBloom,
  titleId, price, logLink, photoFallback, directionsAddress,
}: {
  venue: DogEvidence & Pick<Venue, "id" | "name" | "kind" | "primaryBorough" | "locality" | "latitude" | "longitude" | "address" | "imageUrl">;
  titleId?: string;
  price?: ReactNode;
  logLink?: ReactNode;
  photoFallback?: ReactNode;
  directionsAddress?: string | null;
  onGrabDragStart?: (event: React.PointerEvent<HTMLElement>) => void;
  onGrabDragMove?: (event: React.PointerEvent<HTMLElement>) => void;
  onGrabDragEnd?: (event: React.PointerEvent<HTMLElement>) => void;
  actions?: ReactNode;
  communityPhotoUrl?: string | null;
  sheetNotices?: ReactNode;
  priceSlotRef?: (element: HTMLElement | null) => void;
  priceFall?: ReactNode;
  onLogPrice?: () => void;
  reserveLogSpace?: boolean;
  revealBloom?: boolean;
}) {
  const area = venueAreaLabel(venue);
  return (
    <>
      {/* The grab handle is the primary drag surface on mobile — a generous
          hit area (not just the thin visual bar) so it's easy to grab with a
          thumb. Pointer handlers are optional props; when absent (e.g. any
          future non-map usage of this component) it's simply not draggable. */}
      <div
        className="venueSheetGrabZone"
        onPointerDown={onGrabDragStart}
        onPointerMove={onGrabDragMove}
        onPointerUp={onGrabDragEnd}
        onPointerCancel={onGrabDragEnd}
      >
        <span className="venueSheetGrab" aria-hidden="true" />
      </div>
      <div className="venueHero">
        <VenueImage
          className={`venueImage--header venueBaselinePhoto${revealBloom ? " venueRevealBloom" : ""}`}
          sources={[
            { url: venue.imageUrl, provenance: "chain" },
            { url: communityPhotoUrl, provenance: "community" },
          ]}
          alt={`${venue.name} exterior or ${venueKindNoun(venue.kind)} interior photo`}
          fill
          frame="cover"
          fit="cover"
          sizes="(max-width: 1023px) 100vw, 420px"
          maxWidth={1080}
          unavailableFallback={photoFallback ?? (
            <PubSignFallbackSlot name={venue.name} className="venueImage--header venueBaselinePhoto">
              <div className="venueImage venueImage--empty venueImage--header venueImage--named">
                <span>{venue.name}</span>
              </div>
            </PubSignFallbackSlot>
          )}
        />
        {actions}
      </div>

      {sheetNotices}

      {/* The name, what and where it is, and the price beside them. The
          kicker is brand, never a label for the panel itself. */}
      <div className="venueHeroHead">
        <div className="venueHeroName">
          <h3 id={titleId} tabIndex={-1}>{venue.name}</h3>
          <p className="venueHeroMeta">{`${venueKindLabel(venue.kind)} · ${area}`}</p>
          {(!venue.kind || venue.kind === "pub" || venue.kind === "bar") && <DogPolicy venue={venue} />}
          <VenueDirectionsButton venue={venue} address={directionsAddress} />
        </div>
        <div className="venueHeroPriceActions" data-sheet-lead>
          <div className="venueHeroPrice" ref={priceSlotRef} data-venue-hero-price="">{price}</div>
          {priceFall}
          {logLink}
          {onLogPrice || reserveLogSpace ? (
            <Button type="button" variant="secondary" className="venueHeroLog" disabled={!onLogPrice}
              aria-hidden={reserveLogSpace} onClick={onLogPrice}>
              {LOG_PRICE_DOOR_LABEL}
            </Button>
          ) : null}
        </div>
      </div>
    </>
  );
}
