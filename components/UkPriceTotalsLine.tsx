import type { UkPriceTotals } from "@/lib/ukPriceTotals.server";

/** How many prices we list, in the same words on the desktop home page and in the map search. */
export default function UkPriceTotalsLine({ totals, className }: { totals?: UkPriceTotals | null; className?: string }) {
  if (!totals) return null;
  return (
    <p className={className} data-uk-price-totals>
      <strong>{totals.pints.toLocaleString("en-GB")}</strong> pint prices and{" "}
      <strong>{totals.otherDrinks.toLocaleString("en-GB")}</strong> other drink prices across the UK.
    </p>
  );
}
