"use client";

import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import { createPortal } from "react-dom";

import VenueHero from "./inspector/VenueHero";
import { VenueHeroPriceSlotContext } from "./inspector/venueHeroPriceSlot";
import { isPubVenue } from "@/lib/venueKindFilters";
import { tabsForVenue } from "@/lib/venueInspectorTabs";
import VenueSheetSkeleton from "@/components/map/VenueSheetSkeleton";
import { useSheetFooterSlot } from "@/components/mobile/sheetFooterContext";
import { shouldWarmMapIntent } from "@/lib/mapWarmup";
import { PINS_VISIBLE_EVENT } from "@/lib/performanceMarks";
import "./inspector/venueActionCard.css";

// The panel is its own chunk, and on a throttled phone a tap fetches it behind
// the basemap tiles: 202 KB landed 11.9 s after the tap on Slow 4G. The price
// row is already read by the map, so the footer shows it while the chunk is
// out, in the card's own frame, and the real card replaces it in place. The
// pub's price read starts here too: an estimate reads "Loading prices…" until
// it lands, and inside the chunk it started 12 s after the tap.
const VenueInspector = lazy(() => import("@/components/map/VenueInspector"));

// A tap fetched the chunk behind the basemap tiles. Fetched at the first idle
// moment after the pins show, it is in hand for most taps: on Slow 4G a tap
// 5 s after the first priced pin drew the full panel in 0.6 s, not 5.4 s, and
// the first priced pin did not move.
if (typeof window !== "undefined") {
  window.addEventListener(
    PINS_VISIBLE_EVENT,
    () => {
      if (!shouldWarmMapIntent(navigator)) return;
      const warm = () => void import("@/components/map/VenueInspector").catch(() => {});
      if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(warm, { timeout: 4000 });
      else setTimeout(warm, 0);
    },
    { once: true },
  );
}

type Props = ComponentProps<typeof VenueInspector>;

function PendingVenue({ venue, actionSummary, acceptanceError, onGrabDragStart, onGrabDragMove, onGrabDragEnd }: Props) {
  const footerSlot = useSheetFooterSlot();
  const [priceSlot, setPriceSlot] = useState<HTMLElement | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);

  // Suspense replaces the focused button. Hand focus only to its matching
  // action in this drawer, never to a different pub or a newly opened modal.
  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    return () => {
      const focused = document.activeElement;
      if (!(focused instanceof HTMLElement) || !focused.dataset.planDoor || !card.contains(focused)) return;
      const drawer = card.closest(".mapDrawer, .mobileSharedSheet");
      queueMicrotask(() => {
        if (document.activeElement !== document.body) return;
        const next = drawer?.querySelector<HTMLElement>("[data-venue-action-card] [data-plan-door]");
        if (!next || next.dataset.planDoor !== focused.dataset.planDoor) return;
        if (next.closest<HTMLElement>("[data-venue-action-card]")?.dataset.venueActionCard === venue.id) {
          next.focus({ preventScroll: true });
        }
      });
    };
  }, [footerSlot, venue.id]);

  if (!actionSummary) return <VenueSheetSkeleton />;
  const card = (
    <div ref={cardRef} className="venueActionCard" role="group" aria-label={`${venue.name}, price and actions`}>
      {actionSummary}
      {footerSlot && isPubVenue(venue) ? <div className="venueActionCardPendingActions" aria-hidden="true" /> : null}
      {acceptanceError ? <span role="alert" className="venueSheetShareFeedback error">{acceptanceError}</span> : null}
    </div>
  );
  return (
    <div className="venueInspector venuePendingSummary">
      <VenueHero
        venue={venue} priceSlotRef={setPriceSlot}
        onGrabDragStart={onGrabDragStart}
        onGrabDragMove={onGrabDragMove}
        onGrabDragEnd={onGrabDragEnd}
      />
      <div className="venueTabs" aria-hidden="true" data-sheet-lead>
        {tabsForVenue(venue.kind).map(({ key, label }) => <span key={key} className="tabButton--venue venueTab">{label}</span>)}
      </div>
      <VenueHeroPriceSlotContext.Provider value={priceSlot}>
        {footerSlot ? createPortal(card, footerSlot) : card}
      </VenueHeroPriceSlotContext.Provider>
      <div className="venueSheetSkeleton" role="status">
        <span className="venueSheetSkeletonLabel">Loading full venue details…</span>
        <div className="venueSheetSkeletonBody" aria-hidden="true"><span /><span /><span /></div>
      </div>
    </div>
  );
}

export default function LazyVenueInspector(props: Props) {
  const loadVenue = props.communityPrices.loadVenue;
  const venueId = props.venue.id;
  useEffect(() => {
    loadVenue(venueId);
  }, [loadVenue, venueId]);
  return (
    <Suspense fallback={<PendingVenue {...props} />}>
      <VenueInspector {...props} />
    </Suspense>
  );
}
