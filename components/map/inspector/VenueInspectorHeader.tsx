"use client";

import type { ReactNode } from "react";

import { useTrailingEdgeFade } from "@/lib/useTrailingEdgeFade";
import type { Venue } from "@/lib/venues";
import type { TabKey } from "@/lib/venueInspectorTabs";
import VenueTonightChips from "@/components/map/VenueTonightChips";
import { TabButton } from "@/components/ui/tabs";

import VenueHeroActions from "./VenueHeroActions";
import VenueHero from "./VenueHero";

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
      <VenueHero
        onGrabDragStart={onGrabDragStart}
        onGrabDragMove={onGrabDragMove}
        onGrabDragEnd={onGrabDragEnd}
        venue={venue}
        communityPhotoUrl={communityPhotoUrl}
        actions={<VenueHeroActions venue={venue} shareVenue={shareVenue} />}
        sheetNotices={sheetNotices}
        priceSlotRef={priceSlotRef}
        priceFall={priceFall}
        onLogPrice={onLogPrice}
        revealBloom={revealBloom}
      />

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
