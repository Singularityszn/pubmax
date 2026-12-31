"use client";

import type { ReactNode } from "react";
import { Sheet } from "@/components/ui/sheet";

import "./mapPhoneVenueSheet.css";

export default function MapPhoneVenueSheet({ open, status, distances, fromReader = false, onClose, backLabel, onBack, onHome, homeTitle, children }: {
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
      title="Pubs in this view"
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
