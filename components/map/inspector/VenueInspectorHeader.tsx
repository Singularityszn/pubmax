"use client";

import type { ReactNode } from "react";
import Link from "next/link";

import type { Venue } from "@/lib/venues";
import type { TabKey } from "@/lib/venueInspectorTabs";
import type { TabDef } from "./useInspectorTabs";
import VenueTonightChips from "@/components/map/VenueTonightChips";
import VenueSectionTabs from "./VenueSectionTabs";

import { useVenueQuickLists } from "@/components/savedpubs/useVenueQuickLists";
import { usePubSaveFeedback } from "@/components/savedpubs/PubSaveReturn";
import { Button } from "@/components/ui/button";
import VenueHeroActions from "./VenueHeroActions";
import VenueHero from "./VenueHero";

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
  const resumed = usePubSaveFeedback();
  const lists = useVenueQuickLists(venue.id, venue.kind, venue.name, resumed.lists);
  return (
    <>
      <VenueHero
        onGrabDragStart={onGrabDragStart}
        onGrabDragMove={onGrabDragMove}
        onGrabDragEnd={onGrabDragEnd}
        venue={venue}
        communityPhotoUrl={communityPhotoUrl}
        actions={<VenueHeroActions key={venue.id} venue={venue} shareVenue={shareVenue} lists={{ ...lists, busy: lists.busy || resumed.saving }} />}
        sheetNotices={<>
          {sheetNotices}
          {resumed.notice ?? (lists.retry ? (
            <div className="pubSaveReceipt" role="status">
              Couldn’t load your lists.
              <Button variant="secondary" size="sm" onClick={lists.retry}>Try again</Button>
            </div>
          ) : lists.notice && (
            <div className="pubSaveReceipt">
              <span role="status">{lists.notice}</span>
              {lists.shareHref && (
                <Button asChild variant="secondary" shape="pill">
                  <Link<string> href={lists.shareHref} prefetch={false}>Share with friends</Link>
                </Button>
              )}
            </div>
          ))}
        </>}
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

      <VenueSectionTabs tabs={TABS} tab={tab} tabRefs={tabRefs} selectTab={selectTab}
        onTabKeyDown={onTabKeyDown} onTabStripScroll={onTabStripScroll} />
    </>
  );
}
