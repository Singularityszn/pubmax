import { Suspense } from "react";

import { PintPriceBadge } from "@/components/PriceBadge";
import { formatObservedDate } from "@/lib/dataFreshnessFormat";
import { pintDisplayName } from "@/lib/pubPintRows";
import type { VenuePintDisplay } from "@/lib/venuePintDisplay.server";

export type StoredPint = { priceGbp: number; pintName?: string | null; observedOn: string | null; estimated?: boolean };
/** What the map shows once the logged prices are read, or no answer. */
export type ShownPintRead = { answered: true; pint: VenuePintDisplay | null } | { answered: false };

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

function PubPintHeading({ venueId, pint }: { venueId: string; pint: StoredPint }) {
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

async function ShownPint({ venueId, stored, shown }: {
  venueId: string;
  stored: StoredPint | null;
  shown: Promise<ShownPintRead>;
}) {
  const read = await shown;
  if (!read.answered) return stored && <PubPintHeading venueId={venueId} pint={stored} />;
  const { pint } = read;
  if (!pint) return stored && !stored.estimated ? <PubPintHeading venueId={venueId} pint={stored} /> : null;
  return <PubPintHeading venueId={venueId} pint={pint.priceGbp === stored?.priceGbp ? stored : { ...pint, observedOn: null }} />;
}

/** The pint price that the map shows. The stored price stands while the logged prices load, and when they do not. */
export function PubPint({ venueId, stored, shown }: {
  venueId: string;
  stored: StoredPint | null;
  shown: Promise<ShownPintRead>;
}) {
  return (
    <Suspense fallback={stored && <PubPintHeading venueId={venueId} pint={stored} />}>
      <ShownPint venueId={venueId} stored={stored} shown={shown} />
    </Suspense>
  );
}
