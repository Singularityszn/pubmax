import { Suspense } from "react";

import { PintPriceBadge } from "@/components/PriceBadge";
import { formatObservedDate } from "@/lib/dataFreshnessFormat";
import { pintDisplayName } from "@/lib/pubPintRows";
import type { VenuePintDisplay } from "@/lib/venuePintDisplay.server";

export type RecordedPint = { priceGbp: number; pintName?: string | null; observedOn: string | null };

export function formatRecordedPriceDay(day: string | null, full = false): string | null {
  if (!day) return null;
  const date = new Date(`${day}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return null;
  if (full) return formatObservedDate(date);
  const year = date.getFullYear() === new Date().getFullYear() ? undefined : "numeric";
  return date.toLocaleDateString("en-GB", {
    timeZone: "Europe/London", day: "numeric", month: "short", year,
  });
}

function PubPintHeading({ venueId, pint }: { venueId: string; pint: RecordedPint }) {
  const day = formatRecordedPriceDay(pint.observedOn);
  return (
    <div className="pubPage__price">
      <PintPriceBadge size="display" priceGbp={pint.priceGbp} venueId={venueId} />
      <p className="pubPage__priceLabel">
        <span>Pint price</span>
        {pint.pintName ? <strong>{pintDisplayName(pint.pintName)}</strong> : null}
        {day ? <time dateTime={pint.observedOn ?? undefined} data-price-day="">{day}</time> : null}
      </p>
    </div>
  );
}

async function ShownPint({ venueId, recorded, shown }: {
  venueId: string;
  recorded: RecordedPint | null;
  shown: Promise<VenuePintDisplay | null>;
}) {
  const display = await shown;
  const pint = display && display.priceGbp !== recorded?.priceGbp
    ? { priceGbp: display.priceGbp, observedOn: null } : recorded;
  return pint ? <PubPintHeading venueId={venueId} pint={pint} /> : null;
}

/** The pint price that the map shows. The recorded pint stands while the logged prices load. */
export function PubPint({ venueId, recorded, shown, hasEstimate }: {
  venueId: string;
  recorded: RecordedPint | null;
  shown: Promise<VenuePintDisplay | null>;
  hasEstimate: boolean;
}) {
  const fallback = recorded ? <PubPintHeading venueId={venueId} pint={recorded} />
    : hasEstimate ? <div className="pubPage__price pubPage__price--pending" aria-hidden="true" /> : null;
  return <Suspense fallback={fallback}><ShownPint venueId={venueId} recorded={recorded} shown={shown} /></Suspense>;
}
