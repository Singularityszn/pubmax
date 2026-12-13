import { beerPintServing } from "@/lib/beerPintServing";
import PriceBadge, { PintPriceBadge } from "@/components/PriceBadge";
import { formatGbp } from "@/lib/formatGbp";
import type { PalCard } from "@/lib/palChat";

/** Only beer pints use the pint price comparison. */
export default function PalCardPrice({ card, className }: { card: PalCard; className?: string }) {
  if (typeof card.price !== "number") return null;
  const pint = card.menuEvidence
    ? card.menuEvidence.menu === "drink" && beerPintServing(card.menuEvidence.category, card.menuEvidence.serving, card.menuEvidence.itemName)
    : card.provenance.kind === "directory";
  return pint ? <PintPriceBadge className={className} priceGbp={card.price} venueId={card.venueId || null} />
    : <PriceBadge className={className}>{formatGbp(card.price)}</PriceBadge>;
}
