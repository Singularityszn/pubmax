import {
  priceStandingFigure,
  type PriceStandingDecision,
} from "@/lib/priceTier";
import type { PriceCurrency } from "@/lib/formatGbp";
import { priceBand, priceBandClass, type PriceBandArea } from "@/lib/priceBand";
import { trustPillLabel } from "@/lib/trustPill";

import "./trustPill.css";

export default function TrustPill({
  decision,
  /** Where the figure is read, for the band's thresholds. Absent means the dataset. */
  area,
  className,
  currency = "GBP",
}: {
  decision: PriceStandingDecision;
  area?: PriceBandArea;
  className?: string;
  currency?: PriceCurrency;
}) {
  const { standing } = decision;
  const figure = priceStandingFigure(decision, currency);
  // The band cuts pound prices against pound terciles. A euro figure stays neutral.
  const band = figure && currency === "GBP" ? priceBand(decision.priceGbp, area) : null;
  const classes = ["trustPill", priceBandClass(band), className].filter(Boolean).join(" ");

  return (
    <span
      className={classes}
      data-standing={standing}
      data-price-band={band ?? undefined}
    >
      <span className="trustPillDot" aria-hidden="true" />
      {figure ? <span className="trustPillFigure">{figure}</span> : trustPillLabel(standing)}
    </span>
  );
}
