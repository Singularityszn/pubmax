import type { CSSProperties, ReactNode } from "react";

import {
  priceBand,
  priceBandAreaForVenue,
  priceBandClass,
  priceBandNote,
  type PriceBand,
  type PriceBandPlace,
} from "@/lib/priceBand";
import { currencyForVenueId, formatMoney, type PriceCurrency } from "@/lib/formatGbp";

import styles from "./PriceBadge.module.css";

type PriceBadgeVariant = "baseline" | "current" | "cheap" | "increase" | "neutral";
type PriceBadgeSize = "default" | "compact" | "display";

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
  className?: string;
  style?: CSSProperties;
};

export default function PriceBadge({
  children,
  variant = "neutral",
  size = "default",
  band = null,
  title,
  className,
  style,
}: PriceBadgeProps) {
  const classes = [
    "priceBadge",
    `priceBadge--${variant}`,
    priceBandClass(band),
    // `.price-plaque` is the whole shape and face. The `.ink-stamp` pair left
    // with the bevel and the tilt (captain 6 Sep 2026): every declaration they
    // added here was already overridden by the plaque, apart from the two
    // inset shadows and the lean, which were the defect.
    "price-plaque",
    styles.badge,
    size === "compact" && styles.compact,
    size === "display" && styles.display,
    className,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <span className={classes} style={style} title={title}>
      {children}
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
  place,
  label,
  size,
  className,
  currency,
}: {
  priceGbp: number;
  /** Decides whose terciles the figure is cut against; null reads the dataset's. */
  venueId?: string | null;
  /** Where the pub stands. A pub of the UK layer wears no band without it. */
  place?: PriceBandPlace;
  /** The printed figure when the caller already formatted it ("£4.80"). */
  label?: string;
  size?: PriceBadgeSize;
  className?: string;
  /** Defaults to the venue's own currency. A euro figure wears no band. */
  currency?: PriceCurrency;
}) {
  const shownCurrency = currency ?? (venueId ? currencyForVenueId(venueId) : "GBP");
  const area = priceBandAreaForVenue(venueId, place);
  const band = shownCurrency === "GBP" ? priceBand(priceGbp, area) : null;
  return (
    <PriceBadge
      variant="current"
      size={size}
      band={band}
      title={band ? priceBandNote(band, area) : undefined}
      className={className}
    >
      {label ?? formatMoney(priceGbp, shownCurrency)}
    </PriceBadge>
  );
}
