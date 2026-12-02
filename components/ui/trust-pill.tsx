import {
  priceStandingFigure,
  type PriceStandingDecision,
} from "@/lib/priceTier";
import { priceBand, priceBandClass, type PriceBandArea } from "@/lib/priceBand";
import { trustPillLabel } from "@/lib/trustPill";

import "./trustPill.css";

export default function TrustPill({
  decision,
  /** One line naming the basis and its sample. Estimates only; see estimateBasisNote. */
  /** Where the figure is read, for the band's thresholds. Absent means the dataset. */
  area,
  className,
}: {
  decision: PriceStandingDecision;
  basisNote?: string | null;
  area?: PriceBandArea;
  className?: string;
}) {
  const { standing } = decision;
  const figure = priceStandingFigure(decision);
  const band = figure ? priceBand(decision.priceGbp, area) : null;
  const classes = ["trustPill", priceBandClass(band), className].filter(Boolean).join(" ");

  const pill = (
    <span
      className={classes}
      data-standing={standing}
      data-price-band={band ?? undefined}
    >
      <span className="trustPillDot" aria-hidden="true" />
      {figure ? <span className="trustPillFigure">{figure}</span> : null}
      {!figure ? trustPillLabel(standing) : null}
    </span>
  );

  return pill;
}
