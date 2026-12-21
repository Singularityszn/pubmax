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

/** With `room` the lines keep their height and hold no text, so no reader joins an old drink or day to a new price. */
function PubPintLabel({ pint, room = false }: { pint: StoredPint; room?: boolean }) {
  const day = formatRecordedPriceDay(pint.observedOn);
  const line = (text: string) => room ? { "data-line": text } : { children: text };
  return (
    <p className="pubPage__priceLabel" data-room={room || undefined} aria-hidden={room || undefined}>
      <span {...line("Pint price")} />
      {pint.pintName ? <strong {...line(pintDisplayName(pint.pintName))} /> : null}
      {day ? <time dateTime={room ? undefined : pint.observedOn ?? undefined} data-price-day={room ? undefined : ""} {...line(day)} /> : null}
    </p>
  );
}

/** `replaces` holds the height of the lines it takes the place of, so the page under it stays still. */
function PubPintHeading({ venueId, pint, replaces }: { venueId: string; pint: StoredPint; replaces?: StoredPint | null }) {
  return (
    <div className="pubPage__price">
      <PintPriceBadge size="display" priceGbp={pint.priceGbp} venueId={venueId} />
      <div className="pubPage__priceLabels">
        <PubPintLabel pint={pint} />
        {replaces ? <PubPintLabel pint={replaces} room /> : null}
      </div>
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
  if (pint.priceGbp === stored?.priceGbp) return <PubPintHeading venueId={venueId} pint={stored} />;
  return <PubPintHeading venueId={venueId} pint={{ ...pint, observedOn: null }} replaces={stored} />;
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
