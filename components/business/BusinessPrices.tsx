"use client";

import PubMargins from "@/components/business/PubMargins";
import PubPrices from "@/components/business/PubPrices";

/** What the pub charges, then what each drink costs it. */
export default function BusinessPrices({ venueId, shown }: { venueId: string; /** False while another section is open. */ shown: boolean }) {
  return (
    <div className="businessPricing">
      <PubPrices venueId={venueId} shown={shown} />
      <PubMargins venueId={venueId} />
    </div>
  );
}
