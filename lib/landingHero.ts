// Pure landing policy: no fs or React. The homepage never reads the reader's
// location. The budget the reader picks chooses its pubs (lib/landingBudgetPubs.ts).
// README.md owns the visible layout, labels and location behaviour.

import type { Route } from "next";
import {
  legacyPintPriceObservedAt,
  legacyPintPriceObservedOn,
  namedLegacyPintPriceSource,
  type LegacyPintPrice,
} from "@/lib/drinks";
import { priceStandingFor, type PriceStanding } from "@/lib/priceTier";
import { venueMapUrl } from "@/lib/venueMapUrl";
import { pintDropServingSearch, type PintDropServing } from "@/lib/pintDropServing";

export const LANDING_PRIMARY_HREF = "/map";
export const LANDING_PRIMARY_LABEL = "Open the map";

/**
 * The receipt door's one label, with or without a card behind it (UX audit
 * 16 Oct 2026). It used to read "Still £6.50?", which asked a stranger a
 * riddle about a pub they had never seen; the label now says what the tap
 * does. The general door asks which pub the reader is in before opening
 * a blank price form. Pub-specific confirmation links keep their own seed.
 */
export const LANDING_RECEIPT_LABEL = "Log what you paid";
/** The general price door asks the reader to choose a pub first. */
export const LANDING_FALLBACK_RECEIPT_HREF = "/map?log=1";

/**
 * The Pint Drop door for one pub: the map opens on that pub with the composer
 * open (`log=1` is the owned log intent `components/PubMap.tsx` honours).
 *
 * #1462 — the figure rides with the intent. A tap from a card that printed
 * £6.50 landing on an empty field asks the reader to type back the number it
 * just showed them, so the door carries the price the card printed and the
 * composer opens holding it. It is a SEED and not a submission: `lib/mapLogIntent.ts`
 * ignores anything that is not a positive GBP figure, the field stays editable,
 * and nothing is written until the drinker presses Log it.
 */
export function pintDropDoorHref(venueId: string, priceGbp?: number, serving?: PintDropServing): Route {
  const context = serving ? `&${pintDropServingSearch(serving)}` : "";
  const door = `${venueMapUrl(venueId)}&log=1${context}`;
  // `door` is a venueMapUrl() Route with its query open, so appending keeps it one.
  return (typeof priceGbp === "number" && Number.isFinite(priceGbp) && priceGbp > 0
    ? `${door}&price=${priceGbp.toFixed(2)}`
    : door) as Route;
}

export const LANDING_NEAR_HREF = "/near?locate=1";
const NEAR_DOOR_LABEL = "Cheapest pints near me";

export type LandingQuietDoor = {
  href: Route;
  label: string;
  /** The `landing_cta_clicked` target this door reports. */
  cta: "near" | "plan";
  /** A class the door carries for its own width rule, where it has one. */
  className?: string;
};

/**
 * The static half of the quiet row. The Screen primitive caps that row at two
 * doors, so this table holds two: nearby pints, then Plan.
 * `__tests__/landingFindMyPintHierarchy.test.ts` counts the rendered anchors
 * against it, so a door added or dropped in one place fails the other rather
 * than reading as a number somebody typed (#1503).
 */
export const LANDING_QUIET_DOORS: readonly LandingQuietDoor[] = [
  {
    href: LANDING_NEAR_HREF,
    label: NEAR_DOOR_LABEL,
    cta: "near",
    className: "lpNearDoor",
  },
  { href: "/plan", label: "Plan a night", cta: "plan" },
];

export type AnswerPublisher = { label: string; url: string };

/**
 * THE ONE place a price reader's publisher and standing are read from a pub's
 * price rows: only a row that carries the figure can name its publisher.
 * The standing is what `priceStandingFor` says
 * about that page and the day THAT ROW was last read at its source. The
 * prerendered anchor and a near-you swap both come through here, so a pub
 * cannot read one way at build and another after a tap.
 *
 * The day is the row's own, never the dataset's collection day: a
 * re-collection re-reads only the rows its source still states, and a row it
 * did not read keeps the day it was read. A row that records no read cannot
 * claim a listing.
 */
export function answerEvidenceFor(
  input: { priceGbp: number; prices: readonly LegacyPintPrice[] },
): { publisher: AnswerPublisher | null; standing: PriceStanding; observedOn: string | null } {
  let evidence: { row: LegacyPintPrice; publisher: AnswerPublisher } | null = null;
  for (const row of input.prices) {
    const carriesFigure =
      typeof row.price_gbp === "number" && Math.abs(row.price_gbp - input.priceGbp) < 0.005;
    if (!carriesFigure) continue;
    const named = namedLegacyPintPriceSource(row);
    if (!named) continue;
    evidence = { row, publisher: { label: named.label, url: named.url } };
    break;
  }
  const publisher = evidence?.publisher ?? null;
  const observedAt = evidence ? legacyPintPriceObservedAt(evidence.row) : null;
  const observedOn = evidence ? legacyPintPriceObservedOn(evidence.row) : null;
  const { standing } = priceStandingFor(
    {
      listed:
        publisher && observedAt
          ? { priceGbp: input.priceGbp, sourceUrl: publisher.url, observedAt }
          : null,
    },
  );
  return { publisher, standing, observedOn };
}
