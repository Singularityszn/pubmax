"use client";

import Link from "next/link";
import { useEffect, type ReactNode, type RefObject } from "react";

import { composerAcceptanceStorage, ownsAcceptance, type ComposerRequestOwner } from "@/lib/planComposerHandoff";
import { consumePlanManualArrivalIntent, type resolvePlanManualArrival } from "@/lib/planManualArrival";
import { safeSessionStorage } from "@/lib/safeStorage";
import { venueMapUrl } from "@/lib/venueMapUrl";

import "./planManualArrivalNotice.css";

export default function PlanManualArrivalNotice({ arrival, children, owner }: {
  arrival: ReturnType<typeof resolvePlanManualArrival>;
  children: ReactNode;
  owner: RefObject<ComposerRequestOwner | null>;
}) {
  useEffect(() => {
    if (!arrival.rejectedIntent || !ownsAcceptance(owner.current)) return;
    consumePlanManualArrivalIntent(arrival.rejectedIntent, composerAcceptanceStorage(safeSessionStorage(), owner.current, "session"));
  }, [arrival.rejectedIntent, owner]);

  return <>
    {arrival.notice ? <div className="planComposer__routeStale planManualArrivalNotice" role="status">
      <p>{arrival.notice}</p>
      {arrival.rejectedVenueId ? <Link<string> prefetch={false} href={venueMapUrl(arrival.rejectedVenueId)}>Back to pub</Link> : null}
    </div> : null}
    {children}
  </>;
}
