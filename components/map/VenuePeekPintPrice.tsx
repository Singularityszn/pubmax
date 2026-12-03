import PriceBadge from "@/components/PriceBadge";
import { useDealPrices } from "@/components/map/useDealPrices";
import { DROP_READ_UNAVAILABLE_LINE, firstDropNudgeMayClaimAbsence } from "@/lib/firstDropNudge";
import type { VenuePriceReadStatus } from "@/lib/mapExperienceLens";
import type { PintTrustState } from "@/lib/pintTrust";
import { priceBand, priceBandAreaForVenue, priceBandClass } from "@/lib/priceBand";
import { priceAgeFor } from "@/lib/priceTier";
import { peekPriceChip } from "@/lib/pubMap";
import { formatPrice } from "@/lib/venues";
import type { VenueDropReadStatus } from "@/lib/venueDropRead";
import {
  PRICE_PENDING_LINE,
  venuePriceFallbackPending,
  type VenueBundlePrices,
  type VenuePriceLane,
} from "@/lib/venuePriceLane";

export function peekPriceAging(lane: VenuePriceLane | null): boolean {
  if (lane?.lane === "aged") return true;
  if (lane?.lane === "listed") return priceAgeFor("published", lane.listed.observedAt) === "aging";
  if (lane?.lane === "baseline") return priceAgeFor("published", lane.observedOn) === "aging";
  if (lane?.lane === "sourced") return priceAgeFor("published", lane.sourcedPrice.observedAt) === "aging";
  return false;
}

function PeekPriceFigure({ venueId, lane, price, compact }: {
  venueId: string;
  lane: VenuePriceLane | null;
  price: Pick<NonNullable<ReturnType<typeof peekPriceChip>>, "figure" | "priceGbp" | "observed" | "trust">;
  compact: boolean;
}) {
  const band = priceBand(price.priceGbp, priceBandAreaForVenue(venueId));
  const aging = peekPriceAging(lane);
  const figure = price.observed ? (
    <PriceBadge band={band} className={aging ? "priceBadge--aging" : undefined}>
      {price.figure}
    </PriceBadge>
  ) : (
    <strong className={priceBandClass(band) || undefined}>{price.figure}</strong>
  );
  const trust = { "data-pint-trust": price.trust ?? undefined, "data-venue-id": price.trust ? venueId : undefined };
  if (compact) {
    return (
      <span className="venueCompactPrice" {...trust}>
        {figure}
      </span>
    );
  }
  return (
    <span {...trust}>
      {figure}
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
  oldPriceGbp = null,
  compact = false,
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
  /** The pub's expired listed figure (`venueOldListedPrice`), shown when no lane holds a price. */
  oldPriceGbp?: number | null;
  compact?: boolean;
}) {
  const deals = useDealPrices(venueId, isPub && lane === null && oldPriceGbp === null && !detailLoading);
  const hasDeals = deals.deals.length > 0;
  const pricePending = isPub && venuePriceFallbackPending(
    lane,
    detailLoading ? "loading" : priceReadStatus,
    dropReadStatus,
  );
  if (pricePending) return <span role="status">{PRICE_PENDING_LINE}</span>;

  const chip = peekPriceChip(lane, bundle, pintTrust);
  const price = chip ?? (oldPriceGbp !== null ? { figure: formatPrice(oldPriceGbp), priceGbp: oldPriceGbp, observed: true, trust: null } : null);
  if (isPub && !price?.observed && !firstDropNudgeMayClaimAbsence(dropReadStatus)) {
    return <span role="status"><small>{DROP_READ_UNAVAILABLE_LINE}</small></span>;
  }
  if (price) return <PeekPriceFigure venueId={venueId} lane={lane} price={price} compact={compact} />;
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
