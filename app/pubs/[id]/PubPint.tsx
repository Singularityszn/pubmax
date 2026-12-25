import { Suspense } from "react";

import { PintPriceBadge } from "@/components/PriceBadge";
import { formatObservedDate } from "@/lib/dataFreshnessFormat";
import { loggedPricesSentence } from "@/lib/pintDropAgreement";
import type { PriceBandPlace } from "@/lib/priceBand";
import { pintDisplayName } from "@/lib/pubPintRows";
import type { VenuePintDisplay } from "@/lib/venuePintDisplay.server";
import type { PriceCurrency } from "@/lib/formatGbp";

export type StoredPint = { priceGbp: number; pintName?: string | null; observedOn: string | null; estimated?: boolean };
/** What the map shows once the logged prices are read, or no answer. */
export type ShownPintRead = {
  answered: true;
  pint: VenuePintDisplay | null;
  /** What drinkers logged. One sentence below a different price, or alone where the pub has none. */
  logged?: readonly number[];
} | { answered: false };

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
function PubPintHeading({ venueId, place, pint, replaces, logged, currency = "GBP" }: {
  venueId: string; place?: PriceBandPlace; pint: StoredPint; replaces?: StoredPint | null; logged?: readonly number[]; currency?: PriceCurrency;
}) {
  return (
    <div className="pubPage__price">
      <PintPriceBadge size="display" priceGbp={pint.priceGbp} venueId={venueId} place={place} currency={currency} />
      <div className="pubPage__priceLabels">
        <PubPintLabel pint={pint} />
        {replaces ? <PubPintLabel pint={replaces} room /> : null}
        {logged?.length ? <small>{loggedPricesSentence(logged, undefined, currency)}</small> : null}
      </div>
    </div>
  );
}

type PubPintProps<Shown> = { venueId: string; place?: PriceBandPlace; stored: StoredPint | null; shown: Shown; currency?: PriceCurrency };

function ReadPint({ venueId, place, stored, shown, currency = "GBP" }: PubPintProps<ShownPintRead>) {
  const pint = shown.answered ? shown.pint : null;
  const kept = !pint || pint.priceGbp === stored?.priceGbp;
  const price = kept ? stored : { ...pint, observedOn: null };
  const figures = shown.answered ? shown.logged : undefined;
  const logged = figures?.length === 1 && figures[0] === price?.priceGbp ? undefined : figures;
  if (!price) return logged?.length ? <p className="pubPage__note">{loggedPricesSentence(logged, undefined, currency)}</p> : null;
  return <PubPintHeading venueId={venueId} place={place} pint={price} replaces={kept ? null : stored} logged={logged} currency={currency} />;
}

async function ShownPint({ shown, ...pub }: PubPintProps<Promise<ShownPintRead>>) {
  return <ReadPint {...pub} shown={await shown} />;
}

/**
 * The pint price of the page. The stored price stands while the logged prices load, and when they give no figure.
 * With `finished` there is one price and no fallback, so a robot never reads two.
 */
export function PubPint({ venueId, place, stored, shown, finished, currency = "GBP" }: PubPintProps<Promise<ShownPintRead>> & { finished: ShownPintRead | null; currency?: PriceCurrency }) {
  if (finished) return <ReadPint venueId={venueId} place={place} stored={stored} shown={finished} currency={currency} />;
  return (
    <Suspense fallback={stored && <PubPintHeading venueId={venueId} place={place} pint={stored} currency={currency} />}>
      <ShownPint venueId={venueId} place={place} stored={stored} shown={shown} currency={currency} />
    </Suspense>
  );
}
