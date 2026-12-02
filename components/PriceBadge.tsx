import type { CSSProperties, ReactNode } from "react";

import {
  priceBand,
  priceBandAreaForVenue,
  priceBandClass,
  priceBandNote,
  type PriceBand,
} from "@/lib/priceBand";
import { formatGbp } from "@/lib/formatGbp";

import styles from "./PriceBadge.module.css";

type PriceBadgeVariant = "baseline" | "current" | "cheap" | "increase" | "neutral";
type PriceBadgeSize = "default" | "display";

type PriceBadgeProps = {
  children?: ReactNode;
  variant?: PriceBadgeVariant;
  size?: PriceBadgeSize;
  /**
   * The price band the figure wears (lib/priceBand.ts): red expensive, yellow
   * average, green cheap. Absent or null, the plaque stays neutral, which is
   * what a non-pint figure and a figure nobody banded look like.
   */
  band?: PriceBand | null;
  /**
   * The band's own sentence (`priceBandNote`), naming the third, the count and
   * WHOSE terciles the figure was cut against. Review finding F-21: the note
   * was written and read by nothing, so a figure banded against another city's
   * numbers had no way to say so.
   */
  title?: string;
  aging?: boolean;
  className?: string;
  style?: CSSProperties;
};

export default function PriceBadge({
  children,
  variant = "neutral",
  size = "default",
  band = null,
  title,
  aging = false,
  className,
  style,
}: PriceBadgeProps) {
  const classes = [
    "priceBadge",
    `priceBadge--${variant}`,
    aging && "priceBadge--aging",
    priceBandClass(band),
    // `.price-plaque` is the whole shape and face. The `.ink-stamp` pair left
    // with the bevel and the tilt (captain 6 Sep 2026): every declaration they
    // added here was already overridden by the plaque, apart from the two
    // inset shadows and the lean, which were the defect.
    "price-plaque",
    styles.badge,
    size === "display" && styles.display,
    className,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <span className={classes} style={style} title={title}>
      {children}
      {aging ? <span className="sr-only"> · may have changed</span> : null}
    </span>
  );
}

/**
 * A PINT figure, banded. The one way a pint price is printed on a list row:
 * the band comes from the venue's own city terciles (lib/priceBand.ts) and the
 * band's own sentence rides the title, so a row never restates either. A
 * figure that is not a pint (a deal, a meal) uses `PriceBadge` with no band.
 */
export function PintPriceBadge({
  priceGbp,
  venueId = null,
  label,
  size,
  aging,
  className,
}: {
  priceGbp: number;
  /** Decides whose terciles the figure is cut against; null reads the dataset's. */
  venueId?: string | null;
  /** The printed figure when the caller already formatted it ("£4.80"). */
  label?: string;
  size?: PriceBadgeSize;
  aging?: boolean;
  className?: string;
}) {
  const area = priceBandAreaForVenue(venueId);
  const band = priceBand(priceGbp, area);
  return (
    <PriceBadge
      variant="current"
      size={size}
      aging={aging}
      band={band}
      title={band ? priceBandNote(band, area) : undefined}
      className={className}
    >
      {label ?? formatGbp(priceGbp)}
    </PriceBadge>
  );
}
