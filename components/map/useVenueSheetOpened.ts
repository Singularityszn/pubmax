"use client";

import { useEffect, useRef } from "react";

import { boroughCode } from "@/lib/londonBoroughCode";
import { offerLinkType } from "@/lib/offerSignals";
import { pintPinBucket } from "@/lib/mapPinPrice";
import { priceBandFromBucket } from "@/lib/priceBand";
import { hasPintPriceSemantics, type Venue } from "@/lib/venues";
import { trackEvent } from "@/lib/analytics";
import { countVenueSignal } from "@/lib/venueCounts";
import type { VenueSheetLayer } from "@/lib/analyticsEvents";

/**
 * The ONE emitter of `venue_sheet_opened`.
 *
 * The Map has two venue sheets, one per pub layer (AGENTS.md, "Two pub layers,
 * and only one of them is the product"): `VenueInspector` over the curated
 * index and `UnverifiedPubSheet` over the UK base layer. The release funnel
 * asks whether a landing reached a pub at all, so both must answer it the same
 * way, and a second copy of this guard is how the two would drift.
 *
 * One event per venue: both sheets persist across selections, so the effect
 * re-runs whenever the reader moves to another pub and must not re-fire for the
 * pub already on screen. `trackEvent` is the ordinary consent-gated beacon, so
 * the browser preference and Do Not Track apply to each event.
 *
 */
export function useVenueSheetOpened(venueId: string, layer: VenueSheetLayer, venue?: Venue): void {
  const reportedVenueId = useRef<string | null>(null);
  useEffect(() => {
    if (!venueId || reportedVenueId.current === venueId) return;
    reportedVenueId.current = venueId;
    trackEvent("venue_sheet_opened", { layer });
    countVenueSignal(venueId, "opened");
    const pub = venue && hasPintPriceSemantics(venue) ? venue : null;
    const offerType = offerLinkType(window.location.search, venueId);
    trackEvent("pub_viewed", {
      layer,
      ...(offerType ? { offerType } : {}),
      ...(pub ? {
        demandArea: boroughCode(pub.primaryBorough ?? ""),
        pinBand: priceBandFromBucket(pintPinBucket(pub, undefined)) ?? "unknown",
      } : {}),
    });
  }, [layer, venueId, venue]);
}
