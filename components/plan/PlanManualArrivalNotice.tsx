"use client";

import Link from "next/link";
import { useEffect, type ReactNode } from "react";

import { consumePlanManualArrivalIntent, type resolvePlanManualArrival } from "@/lib/planManualArrival";
import { safeSessionStorage } from "@/lib/safeStorage";
import { venueMapUrl } from "@/lib/venueMapUrl";

import "./planManualArrivalNotice.css";

export default function PlanManualArrivalNotice({ arrival, children }: {
  arrival: ReturnType<typeof resolvePlanManualArrival>;
  children: ReactNode;
}) {
  useEffect(() => {
    consumePlanManualArrivalIntent(arrival.rejectedIntent, safeSessionStorage());
  }, [arrival.rejectedIntent]);

  return <>
    {arrival.notice ? <div className="planComposer__routeStale planManualArrivalNotice" role="status">
      <p>{arrival.notice}</p>
      {arrival.rejectedVenueId ? <Link<string> prefetch={false} href={venueMapUrl(arrival.rejectedVenueId)}>Back to pub</Link> : null}
    </div> : null}
    {children}
  </>;
}
