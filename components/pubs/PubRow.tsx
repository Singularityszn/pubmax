"use client";

import type { Route } from "next";
import { useRef, type ReactNode } from "react";

import { useVisibleVenue } from "@/components/media/useVisibleVenuePhoto";
import MapVenueThumbnail from "@/components/mobile/MapVenueThumbnail";
import { PintPriceBadge } from "@/components/PriceBadge";
import { RowListItem } from "@/components/ui/row-list";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { venueAreaLabel } from "@/lib/venueDisplay";
import { venueRowPint } from "@/lib/venueRowPint";
import type { ZonePintIndex } from "@/lib/zones";

import "./pubRow.css";

/** One pub in a person's list. Its photo, area and price load when the row is on screen. */
export default function PubRow({ venueId, name, href, place, line, action, zoneIndex = null }: {
  venueId: string;
  name: string;
  href?: Route;
  /** The viewer's own place for the pub. Null keeps the gap in a list where other rows have one. */
  place?: number | null;
  /** What the list knows about the pub, such as a day. */
  line?: string;
  action?: ReactNode;
  zoneIndex?: ZonePintIndex | null;
}) {
  const slot = useRef<HTMLSpanElement>(null);
  const venue = useVisibleVenue(slot, venueId);
  const pint = venue && isPublicRankablePub(venue) ? venueRowPint(venue, zoneIndex) : null;
  return (
    <RowListItem
      className="pubRow"
      href={href ?? (`/pubs/${encodeURIComponent(venueId)}` as Route)}
      lead={
        <span ref={slot} className="pubRowLead">
          {place === undefined ? null : <span className="pubRowPlace">{place}</span>}
          <MapVenueThumbnail name={name} venueId={venueId} />
        </span>
      }
      title={name}
      meta={[venue ? venueAreaLabel(venue) : null, line].filter(Boolean).join(" · ") || "\u00a0"}
      trailing={pint || action ? (
        <>
          {pint ? <PintPriceBadge priceGbp={pint.priceGbp} label={pint.label} venueId={venueId} size="compact" /> : null}
          {action}
        </>
      ) : undefined}
    />
  );
}
