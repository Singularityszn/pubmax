"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { Button } from "@/components/ui/button";

const VisitReportPanel = dynamic(() => import("@/components/visits/VisitReportPanel"));

export default function PalVisitNotes({ venueId, name }: { venueId: string; name: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="ghost" aria-expanded={open} aria-label={`Noise and seats at ${name}`} onClick={() => setOpen(!open)}>
        Noise and seats
      </Button>
      {open ? (
        <div className="palChatCardBody">
          <VisitReportPanel venueId={venueId} venueName={name} mode="peek" />
        </div>
      ) : null}
    </>
  );
}
