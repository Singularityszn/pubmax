"use client";

import { Suspense, useEffect, useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import { createPortal } from "react-dom";

import VenueHero from "./inspector/VenueHero";
import { loadVenueSheet } from "./loadVenueSheet";
import { lazyPanel, PARENT_SUSPENSE } from "./lazyPanel";
import { VenueHeroPriceSlotContext } from "./inspector/venueHeroPriceSlot";
import { isPubVenue } from "@/lib/venueKindFilters";
import { tabsForVenue } from "@/lib/venueInspectorTabs";
import VenueSheetSkeleton from "@/components/map/VenueSheetSkeleton";
import { useSheetFooterSlot } from "@/components/mobile/sheetFooterContext";
import "./inspector/venueActionCard.css";

// The panel is its own chunk, and on a throttled phone a tap fetches it behind
// the basemap tiles: 202 KB landed 11.9 s after the tap on Slow 4G. The price
// row is already read by the map, so the footer shows it while the chunk is
// out, in the card's own frame, and the real card replaces it in place. The
// pub's price read starts here too: an estimate reads "Loading prices…" until
// it lands, and inside the chunk it started 12 s after the tap.
const VenueInspector = lazyPanel(loadVenueSheet, "Couldn't load this place.", PARENT_SUSPENSE);

type Props = ComponentProps<typeof VenueInspector>;

function PendingVenue({ venue, actionSummary, acceptanceError, phonePrice, onGrabDragStart, onGrabDragMove, onGrabDragEnd }: Props) {
  const footerSlot = useSheetFooterSlot();
  const [priceSlot, setPriceSlot] = useState<HTMLElement | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  // Suspense replaces the focused control. Hand focus only to its matching
  // action in this drawer, never to a different pub or a newly opened modal.
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    return () => {
      const focused = document.activeElement;
      if (!(focused instanceof HTMLElement)) return;
      const isDirections = panel.contains(focused) && focused.matches(".venueHeroWhere");
      if (!isDirections && (!focused.dataset.planDoor || !(footerSlot ?? panel).contains(focused))) return;
      const drawer = panel.closest(".mapDrawer, .mobileSharedSheet");
      queueMicrotask(() => {
        if (document.activeElement !== document.body) return;
        const target = isDirections
          ? drawer?.querySelector<HTMLElement>(".venueInspector[data-venue-id] .venueHeroWhere")
          : drawer?.querySelector<HTMLElement>("[data-venue-action-card] [data-plan-door]");
        if (!target || target.dataset.planDoor !== focused.dataset.planDoor) return;
        const owner = isDirections
          ? target.closest<HTMLElement>(".venueInspector")?.dataset.venueId
          : target.closest<HTMLElement>("[data-venue-action-card]")?.dataset.venueActionCard;
        if (owner === venue.id) target.focus({ preventScroll: true });
      });
    };
  }, [footerSlot, venue.id]);

  if (!actionSummary) return <VenueSheetSkeleton />;
  const card = (
    <div className="venueActionCard" role="group" aria-label={`${venue.name}, price and actions`}>
      {actionSummary}
      {footerSlot && isPubVenue(venue) ? <div className="venueActionCardPendingActions" aria-hidden="true" /> : null}
      {acceptanceError ? <span role="alert" className="venueSheetShareFeedback error">{acceptanceError}</span> : null}
    </div>
  );
  return (
    <div ref={panelRef} className="venueInspector venuePendingSummary">
      <VenueHero
        venue={venue} priceSlotRef={setPriceSlot}
        reserveLogSpace={phonePrice && isPubVenue(venue)}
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
