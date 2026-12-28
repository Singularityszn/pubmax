"use client";

import PubMargins from "@/components/business/PubMargins";
import PubPrices from "@/components/business/PubPrices";

/** What the pub charges, then what each drink costs it. */
export default function BusinessPrices({ venueId }: { venueId: string }) {
  return (
    <div className="businessPricing">
      <PubPrices venueId={venueId} />
      <PubMargins venueId={venueId} />
    </div>
  );
}
