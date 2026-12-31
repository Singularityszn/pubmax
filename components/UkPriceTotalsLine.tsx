import type { UkPriceTotals } from "@/lib/ukPriceTotals.server";

/** How many prices we list, in the same words on the home page and the map. */
export default function UkPriceTotalsLine({ totals, className }: { totals?: UkPriceTotals | null; className?: string }) {
  if (!totals) return null;
  return (
    <p className={className} data-uk-price-totals>
      <strong>{totals.listed.toLocaleString("en-GB")}</strong> drink prices and{" "}
      <strong>{totals.estimates.toLocaleString("en-GB")}</strong> estimates across{" "}
      <strong>{totals.venues.toLocaleString("en-GB")}</strong> UK pubs and bars.
    </p>
  );
}
