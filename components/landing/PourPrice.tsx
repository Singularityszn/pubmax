import PriceBadge, { PintPriceBadge } from "@/components/PriceBadge";
import { formatPence } from "@/lib/formatGbp";
import type { PourDrinkRow, PourLaneId } from "@/lib/landingPourData";

export default function PourPrice({ row, lane }: { row: PourDrinkRow; lane: PourLaneId }) {
  const figure = formatPence(row.pricePence);
  return lane === "beer"
    ? <PintPriceBadge priceGbp={row.pricePence / 100} venueId={row.venueId} label={figure} size="compact" />
    : <PriceBadge size="compact">{figure}</PriceBadge>;
}
