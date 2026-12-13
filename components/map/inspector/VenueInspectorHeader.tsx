"use client";


import type { ReactNode } from "react";

import { useTrailingEdgeFade } from "@/lib/useTrailingEdgeFade";
import type { Venue } from "@/lib/venues";
import type { TabKey } from "@/lib/venueInspectorTabs";
import { venueKindLabel, venueKindNoun } from "@/lib/venueKindFilters";
import { venueAreaLabel } from "@/lib/venueDisplay";
import VenueTonightChips from "@/components/map/VenueTonightChips";
import VenueImage from "@/components/media/VenueImage";
import { TabButton } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { LOG_PRICE_DOOR_LABEL } from "@/lib/logPriceDoorLabel";

import VenueDirectionsButton from "./VenueDirectionsButton";
import VenueHeroActions from "./VenueHeroActions";
import "./venueHero.css";

type TabDef = { key: TabKey; label: string };

type VenueInspectorHeaderProps = {
  venue: Venue;
  sheetNotices?: ReactNode;
  /** The "Cheaper now" line under the price, or null. */
  priceFall?: ReactNode;
  /** Most recent community Pint Drop photo for this venue (E3′ fallback source). */
  communityPhotoUrl?: string | null;
  TABS: TabDef[];
  tab: TabKey;
  tabRefs: React.MutableRefObject<Record<TabKey, HTMLButtonElement | null>>;
  selectTab: (key: TabKey) => void;
  onTabKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>, current: TabKey) => void;
  onGrabDragStart?: (event: React.PointerEvent<HTMLElement>) => void;
  onGrabDragMove?: (event: React.PointerEvent<HTMLElement>) => void;
  onGrabDragEnd?: (event: React.PointerEvent<HTMLElement>) => void;
  onTabStripScroll?: () => void;
  /** Receives the element beside the name that shows the price (venueHeroPriceSlot). */
  priceSlotRef?: (element: HTMLElement | null) => void;
  onLogPrice?: () => void;
  shareVenue: () => Promise<void>;
  revealBloom?: boolean;
  revealRecord?: boolean;
  revealRecordLate?: boolean;
};

export default function VenueInspectorHeader({
  venue,
  sheetNotices,
  priceFall = null,
  communityPhotoUrl,
  TABS,
  tab,
  tabRefs,
  selectTab,
  onTabKeyDown,
  onGrabDragStart,
  onGrabDragMove,
  onGrabDragEnd,
  onTabStripScroll,
  priceSlotRef,
  onLogPrice,
  shareVenue,
  revealBloom = false,
  revealRecord = false,
  revealRecordLate = false,
}: VenueInspectorHeaderProps) {
  const { ref: tabStripRef, faded } = useTrailingEdgeFade<HTMLDivElement>();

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
      {/* The photo leads, with the pub's own buttons over it. Keep photo
          selection and the final fallback in VenueImage. */}
      <div className="venueHero">
        <VenueImage
          className={`venueImage--header venueBaselinePhoto${revealBloom ? " venueRevealBloom" : ""}`}
          sources={[
            { url: venue.imageUrl, provenance: "chain" },
            { url: communityPhotoUrl, provenance: "community" },
          ]}
          alt={`${venue.name} exterior or ${venueKindNoun(venue.kind)} interior photo`}
          venueName={venue.name}
          venueArea={venueAreaLabel(venue)}
          width={720}
          height={420}
        />
        <VenueHeroActions venue={venue} shareVenue={shareVenue} />
      </div>

      {sheetNotices}

      {/* The name, what and where it is, and the price beside them. The
          kicker is brand, never a label for the panel itself. */}
      <div className="venueHeroHead">
        <div className="venueHeroName">
          <h3 tabIndex={-1}>{venue.name}</h3>
          <p className="venueHeroMeta">{`${venueKindLabel(venue.kind)} · ${venueAreaLabel(venue)}`}</p>
          <VenueDirectionsButton venue={venue} />
        </div>
        <div className="venueHeroPriceActions">
          <div className="venueHeroPrice" ref={priceSlotRef} data-venue-hero-price="" />
          {priceFall}
          {onLogPrice ? <Button type="button" variant="secondary" className="venueHeroLog" onClick={onLogPrice}>{LOG_PRICE_DOOR_LABEL}</Button> : null}
        </div>
      </div>

      {/* What's on at this venue tonight (A1) — pure sheet DOM, fail-soft. */}
      <VenueTonightChips
        id={venue.id}
        name={venue.name}
        latitude={venue.latitude}
        longitude={venue.longitude}
        revealRecord={revealRecord}
        revealRecordLate={revealRecordLate}
      />

      {/* The right-edge fade is drawn only while something really is off the
          edge (lib/useTrailingEdgeFade.ts). A static mask left the last tab
          half-faded at the end of the scroll on a 390px phone, and half opacity
          is how this product draws a control a reader may not use. */}
      <div
        ref={tabStripRef}
        className="venueTabs"
        onScroll={onTabStripScroll}
        data-trailing-fade={faded ? "on" : "off"}
        data-sheet-lead
        role="tablist"
        aria-label="Venue detail sections"
      >
        {TABS.map(({ key, label }) => {
          const active = tab === key;
          return (
            <TabButton
              key={key}
              variant="venue"
              selected={active}
              id={`venueTab-${key}`}
              aria-controls={`venuePanel-${key}`}
              aria-label={label}
              className={active ? "venueTab active" : "venueTab"}
              ref={(el) => {
                tabRefs.current[key] = el;
              }}
              onClick={() => selectTab(key)}
              onKeyDown={(event) => onTabKeyDown(event, key)}
            >
              {label}
            </TabButton>
          );
        })}
      </div>
    </>
  );
}
