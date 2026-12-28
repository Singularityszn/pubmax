import type { PlanNightPlace } from "@/components/map/PlanNightMap";
import { currencyForVenueId, formatMoneyPence } from "@/lib/formatGbp";
import type { NightArea } from "@/lib/nightAreas";
import { routeStopPricePence } from "@/lib/planRouteView";
import type { PlanVenueOption } from "@/lib/planVenueOptions";
import { priceBand, priceBandAreaForVenue, priceBandClass } from "@/lib/priceBand";

/** Where the map behind the form looks: the start pub with its price, or the chosen area. */
export function planNightPlace(
  pub: PlanVenueOption | undefined,
  stop: Parameters<typeof routeStopPricePence>[0] | undefined,
  area: Pick<NightArea, "centre"> | undefined,
): PlanNightPlace | null {
  if (pub?.lat !== undefined && pub.lng !== undefined) {
    const pence = stop ? routeStopPricePence(stop) : null;
    const currency = currencyForVenueId(pub.id);
    return {
      lat: pub.lat, lng: pub.lng, isPub: true,
      price: pence === null ? null : {
        label: formatMoneyPence(pence, currency),
        className: currency === "EUR" ? "" : priceBandClass(priceBand(pence / 100, priceBandAreaForVenue(pub.id, pub))),
      },
    };
  }
  return area ? { ...area.centre, isPub: false, price: null } : null;
}
