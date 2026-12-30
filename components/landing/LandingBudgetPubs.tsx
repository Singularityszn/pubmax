"use client";

import { PintPriceBadge } from "@/components/PriceBadge";
import MovingText from "@/components/motion/MovingText";
import { Chip } from "@/components/ui/chip";
import { RowList, RowListItem } from "@/components/ui/row-list";
import { formatGbp } from "@/lib/formatGbp";
import type { LandingBudget } from "@/lib/landingBudgetPubs";
import { venueMapUrl } from "@/lib/venueMapUrl";

import "./landingBudgetPubs.css";

/** The phone hero's budget and the real pubs inside it. */
export default function LandingBudgetPubs({ budgets, maxPrice, onBudget }: {
  budgets: readonly LandingBudget[];
  maxPrice: number;
  onBudget: (maxPrice: number) => void;
}) {
  const pubs = budgets.find((budget) => budget.maxPrice === maxPrice)?.pubs ?? [];
  return (
    <div className="lpBudget">
      <div className="lpBudgetChips" role="group" aria-label="Most you'll pay for a pint">
        {budgets.map((budget) => (
          <Chip key={budget.maxPrice} aria-pressed={budget.maxPrice === maxPrice} onClick={() => onBudget(budget.maxPrice)}>
            {formatGbp(budget.maxPrice)}
          </Chip>
        ))}
      </div>
      <p className="lpBudgetArea" role="status"><MovingText mode="roll">{formatGbp(maxPrice)}</MovingText> or less in central London</p>
      <RowList label="Pubs in your budget">
        {pubs.map((pub) => (
          <RowListItem
            key={pub.id}
            href={venueMapUrl(pub.id)}
            title={pub.name}
            meta={pub.borough}
            trailing={<PintPriceBadge priceGbp={pub.priceGbp} venueId={pub.id} place={pub} />}
          />
        ))}
      </RowList>
    </div>
  );
}
