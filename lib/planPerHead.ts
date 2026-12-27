import { formatMoneyPence } from "@/lib/formatGbp";
import { routePriceTotals, routeStopPricePence, type RouteViewStop } from "@/lib/planRouteView";

export function planCostPerHead(stops: readonly RouteViewStop[]) {
  const { pricePence, currency } = routePriceTotals(stops.map((stop) => routeStopPricePence(stop)), stops);
  if (pricePence === null || !currency) return null;
  return { amount: formatMoneyPence(pricePence, currency), isPint: stops.every((stop) => stop.displayPrice?.pint) };
}
