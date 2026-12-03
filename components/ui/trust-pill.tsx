import {
  priceStandingFigure,
  type PriceStandingDecision,
} from "@/lib/priceTier";
import { priceBand, priceBandClass, type PriceBandArea } from "@/lib/priceBand";
import { trustPillLabel } from "@/lib/trustPill";

import "./trustPill.css";

export default function TrustPill({
  decision,
  /** Where the figure is read, for the band's thresholds. Absent means the dataset. */
  area,
  className,
}: {
  decision: PriceStandingDecision;
  area?: PriceBandArea;
  className?: string;
}) {
  const { standing } = decision;
  if (standing === "estimate") return null;
  const figure = priceStandingFigure(decision);
  const band = figure ? priceBand(decision.priceGbp, area) : null;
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
