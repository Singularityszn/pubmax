// The Round Receipt: a made plan as a till receipt to share. Pure, so the
// image, its alt text and the tests read the same lines. Prices come from the
// plan's own drink (lib/planStopDrinkPrice.ts) and add up with the plan's one
// total (lib/planRouteView.ts). It is an estimate, never a bill, and has no date.

import { formatPence } from "@/lib/formatGbp";
import { routePriceLabel, routePriceTotals } from "@/lib/planRouteView";
import { NO_PRICE_YET, NO_PRICES_YET } from "@/lib/planStopDrinkPrice";

export const RECEIPT_HEADER = "ESTIMATE · NOT A BILL";

export type PlanReceipt = {
  title: string;
  drinkLine: string;
  rows: { label: string; price: string }[];
  total: { label: string; price: string | null };
  cheapest: string | null;
  /** The site's origin. A receipt never carries a plan or invite link. */
  site: string;
  /** One sentence for the image's alt text and the share text. */
  summary: string;
};

export function planReceipt(input: {
  title: string;
  drinkName: string;
  stops: readonly { venueName: string }[];
  prices: readonly (number | null)[];
  site: string;
}): PlanReceipt {
  const totals = routePriceTotals(input.prices);
  const rows = input.stops.map((stop, index) => {
    const pence = input.prices[index] ?? null;
    return { label: `${index + 1} ${stop.venueName}`, price: pence === null ? NO_PRICE_YET : formatPence(pence) };
  });
  let cheapest: string | null = null;
  let cheapestPence = Infinity;
  for (const [index, stop] of input.stops.entries()) {
    const pence = input.prices[index] ?? null;
    if (pence !== null && pence < cheapestPence) [cheapest, cheapestPence] = [stop.venueName, pence];
  }
  const total = totals.subtotalPence === null
    ? { label: NO_PRICES_YET, price: null }
    : { label: totals.pricePence === null ? `${totals.pricedStops} priced ${totals.pricedStops === 1 ? "stop" : "stops"}` : "A head", price: formatPence(totals.subtotalPence) };
  const stopCount = `${input.stops.length} ${input.stops.length === 1 ? "stop" : "stops"}`;
  return {
    title: input.title,
    drinkLine: `${input.drinkName} at each stop`,
    rows,
    total,
    cheapest,
    site: input.site,
    summary: `${input.title}: ${stopCount}, ${routePriceLabel(totals) ?? NO_PRICES_YET.toLowerCase()}.`,
  };
}
