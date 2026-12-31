"use client";

import type { ReactNode } from "react";
import { Sheet } from "@/components/ui/sheet";
import { pubListHeading } from "@/lib/mapDisplayName";

import "./mapPhoneVenueSheet.css";

export default function MapPhoneVenueSheet({ placeName, open, status, distances, fromReader = false, onClose, backLabel, onBack, onHome, homeTitle, children }: {
  /** What the settled view is called, or null without a map. */
  placeName: string | null;
  open: boolean;
  status: string;
  distances: boolean;
  fromReader?: boolean;
  onClose: () => void;
  backLabel: string | null;
  onBack?: () => void;
  onHome?: () => void;
  homeTitle: string;
  children: ReactNode;
}) {
  return (
    <Sheet
      kind={open ? "venue-list" : null}
      title={pubListHeading(placeName)}
      initialSnap="half"
      closeLabel="Close pub list"
      onClose={onHome ?? onClose}
      onDismiss={backLabel && onBack ? onBack : onHome ?? onClose}
      backLabel={backLabel}
      onBack={onBack}
      homeTitle={homeTitle}
    >
      <div className="mapPhoneVenueList">
        <div className="mapPhoneVenueSummary">
          <span role="status">{status}</span>
          {distances ? <span className={fromReader ? undefined : "sr-only"}>{fromReader ? "Distances from you." : "Distances from the map centre."}</span> : null}
        </div>
        {children}
      </div>
    </Sheet>
  );
}
