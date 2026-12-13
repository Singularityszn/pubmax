import PriceBadge from "@/components/PriceBadge";
import { useDealPrices } from "@/components/map/useDealPrices";
import { DROP_READ_UNAVAILABLE_LINE, firstDropNudgeMayClaimAbsence } from "@/lib/firstDropNudge";
import type { VenuePriceReadStatus } from "@/lib/mapExperienceLens";
import type { PintTrustState } from "@/lib/pintTrust";
import { priceBand, priceBandAreaForVenue, priceBandClass } from "@/lib/priceBand";
import { peekPriceChip } from "@/lib/pubMap";
import type { VenueDropReadStatus } from "@/lib/venueDropRead";
import {
  PRICE_PENDING_LINE,
  venuePriceFallbackPending,
  type VenueBundlePrices,
  venuePriceLaneObservedAt,
  type VenuePriceLane,
} from "@/lib/venuePriceLane";

/** "3 Dec", with the year when it is not this one. */
function headlineDay(observedAt: string | number | null): string | null {
  if (observedAt === null) return null;
  const date = new Date(observedAt);
  if (Number.isNaN(date.getTime())) return null;
  const year = date.getFullYear() === new Date().getFullYear() ? undefined : "numeric";
  return date.toLocaleDateString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", year });
}

// Some published labels hold a page's menu text, or only a strength, instead of a name.
const MENU_TEXT = /[£☘↓]|\b(?:menus?|draught (?:beer|cask)|price range|loading)|^(?:now|copenhagen\s*,\s*denmark)$/i;

/** The listed drink's name, or null where the label does not give one. */
function headlineDrink(label: string | null | undefined): string | null {
  const name = label?.trim() ?? "";
  if (MENU_TEXT.test(name)) return null;
  return /\p{L}{2}/u.test(name.replace(/\b(?:pint|abv)\b/gi, "")) ? name : null;
}

function PeekPriceFigure({ venueId, price, compact, noun, drink, day }: {
  venueId: string;
  /** What the figure buys, under it. Null off a pub. */
  noun: string | null;
  /** The drink the figure buys. A long name is cut short so it cannot push the card's button down. */
  drink: string | null;
  /** The headline's date line. Null where no day is held. */
  day: string | null;
  price: Pick<NonNullable<ReturnType<typeof peekPriceChip>>, "figure" | "priceGbp" | "observed" | "trust">;
  compact: boolean;
}) {
  const band = priceBand(price.priceGbp, priceBandAreaForVenue(venueId));
  const figure = price.observed ? (
    <PriceBadge band={band}>
      {price.figure}
    </PriceBadge>
  ) : (
    <strong className={priceBandClass(band) || undefined} data-price-estimate="">{price.figure}</strong>
  );
  const trust = { "data-pint-trust": price.trust ?? undefined, "data-venue-id": price.trust ? venueId : undefined };
  return (
    <span className={compact ? "venueCompactPrice" : undefined} {...trust}>
      {figure}
      {noun && drink ? (
        <small className="venuePeekDrink"><span>{drink}</span><span> · {noun}</span></small>
      ) : noun ? <small>{noun}</small> : null}
      {day ? <small data-price-day="">{day}</small> : null}
    </span>
  );
}

export default function VenuePeekPintPrice({
  venueId,
  isPub,
  lane,
  bundle,
  pintTrust,
  detailLoading,
  priceReadStatus,
  dropReadStatus,
  onLog,
  compact = false,
  contributorAt = null,
}: {
  venueId: string;
  isPub: boolean;
  lane: VenuePriceLane | null;
  bundle: VenueBundlePrices;
  pintTrust: PintTrustState | null;
  detailLoading: boolean;
  priceReadStatus: VenuePriceReadStatus;
  dropReadStatus: VenueDropReadStatus;
  /** Opens the composer from "No price yet". Absent when the card's coral is
   *  already "Log what you paid" (lib/venuePlanDoor.ts), so the cell only says. */
  onLog?: () => void;
  compact?: boolean;
  /** When the contributor lane's figure was seen. It comes from the signal that gave the figure. */
  contributorAt?: number | null;
}) {
  const deals = useDealPrices(venueId, isPub && lane === null && !detailLoading);
  const hasDeals = deals.deals.length > 0;
  const pricePending = isPub && venuePriceFallbackPending(
    lane,
    detailLoading ? "loading" : priceReadStatus,
    dropReadStatus,
  );
  if (pricePending) return <span role="status">{PRICE_PENDING_LINE}</span>;

  const price = peekPriceChip(lane, bundle, pintTrust);
  if (isPub && !price?.observed && !firstDropNudgeMayClaimAbsence(dropReadStatus)) {
    return <span role="status"><small>{DROP_READ_UNAVAILABLE_LINE}</small></span>;
  }
  if (price) {
    const day = isPub && lane ? headlineDay(venuePriceLaneObservedAt(lane, contributorAt)) : null;
    const drink = lane?.lane === "listed" ? headlineDrink(lane.listed.drinkLabel) : null;
    return <PeekPriceFigure venueId={venueId} price={price} compact={compact} noun={isPub ? "Pint" : null} drink={drink} day={day} />;
  }
  if (!isPub) return null;
  if (deals.status !== "ready") {
    return <span role="status"><small>{deals.status === "loading" ? "Loading…" : "Deal information is unavailable right now."}</small></span>;
  }
  const headline = hasDeals ? "No regular price yet." : "No price yet.";
  if (compact) return <span><strong>{headline}</strong></span>;
  if (!onLog) {
    return (
      <span>
        <strong>{headline}</strong>
        <small>{hasDeals ? "Log a regular price" : "Be the first to log one"}</small>
      </span>
    );
  }
  return (
    <button type="button" className="mobileVenuePeekDrop" onClick={onLog}>
      <strong>{headline}</strong>
      <small>{hasDeals ? "Log a regular price →" : "Be the first →"}</small>
    </button>
  );
}
