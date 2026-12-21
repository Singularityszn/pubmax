import { useEffect } from "react";

import { headlineDrink } from "@/lib/headlineDrink";
import { warmStreetLabelsForVenue } from "@/lib/mapEngineWarm";
import { afterPinsVisible } from "@/lib/performanceMarks";
import PriceBadge from "@/components/PriceBadge";
import { useDealPrices } from "@/components/map/useDealPrices";
import { DROP_READ_UNAVAILABLE_LINE, firstDropNudgeMayClaimAbsence } from "@/lib/firstDropNudge";
import type { VenuePriceReadStatus } from "@/lib/mapExperienceLens";
import type { PintTrustState } from "@/lib/pintTrust";
import { priceBand, priceBandAreaForVenue, priceBandClass } from "@/lib/priceBand";
import { peekPriceChip } from "@/lib/pubMap";
import { useVenueHeroPriceSlot } from "./inspector/venueHeroPriceSlot";
import type { VenueDropReadStatus } from "@/lib/venueDropRead";
import {
  PRICE_PENDING_LINE,
  venuePriceFallbackPending,
  type VenueBundlePrices,
  type VenuePriceLane,
} from "@/lib/venuePriceLane";

function PeekPriceFigure({ venueId, price, compact, noun, drink }: {
  venueId: string;
  /** What the figure buys, under it. Null off a pub. */
  noun: string | null;
  /** The drink the figure buys. A long name is cut short so it cannot push the card's button down. */
  drink: string | null;
  price: Pick<NonNullable<ReturnType<typeof peekPriceChip>>, "figure" | "priceGbp" | "observed" | "trust">;
  compact: boolean;
}) {
  const hero = useVenueHeroPriceSlot();
  const band = priceBand(price.priceGbp, priceBandAreaForVenue(venueId));
  const figure = price.observed ? (
    <PriceBadge size={hero ? "display" : undefined} band={band}>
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
}) {
  const deals = useDealPrices(venueId, isPub && lane === null && !detailLoading);
  useEffect(() => afterPinsVisible(warmStreetLabelsForVenue), []);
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
    const drink = lane?.lane === "listed"
      ? headlineDrink(lane.listed.drinkLabel)
      : lane?.lane === "baseline"
        ? headlineDrink(lane.drinkLabel)
        : null;
    const measure = lane?.lane === "listed" && lane.assumedPint ? "Pint (assumed)" : "Pint";
    return <PeekPriceFigure venueId={venueId} price={price} compact={compact} noun={isPub ? measure : null} drink={drink} />;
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
