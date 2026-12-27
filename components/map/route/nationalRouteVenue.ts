import { currencyForVenueId, poundFigureFor } from "@/lib/formatGbp";
import { basePubPint, basePubWithLoggedPints, type BasePintReports } from "@/lib/loggedPints";
import { pinPriceStack } from "@/lib/mapPinPrice";
import { slimVenueToPin } from "@/lib/slimPins";
import type { UkBasePub } from "@/lib/ukBasePubs";
import type { VenueSignal } from "@/lib/venueSignal";
import type { Venue } from "@/lib/venues";

type RouteVenue = Venue & { routePub?: UkBasePub };

export function nationalRouteVenue(pub: UkBasePub): RouteVenue {
  const { id, name, lat, lng, kind, address } = pub;
  const pint = basePubPint(pub);
  const ireland = currencyForVenueId(id) === "EUR";
  // This same object feeds pound-only map features. Keep the euro quote on the route.
  const venue = slimVenueToPin({
    id, name, lat, lng, kind, borough: "", locality: address.trim() || (ireland ? "Ireland" : "United Kingdom"),
    cheapestPrice: pint ? poundFigureFor(id, pint[0] / 100) : null,
    priceObservedAt: pint?.[1],
  });
  return { ...venue, address, routePub: pub };
}

export function routePintPrice(venue: RouteVenue, signal: VenueSignal | undefined, loggedPints: BasePintReports): number | null {
  if (!venue.routePub) return pinPriceStack(venue, signal, null, null).sourcedPrice;
  // The selected pub can leave the viewport. Its price must not depend on the visible rows.
  const pint = basePubPint(basePubWithLoggedPints(venue.routePub, loggedPints));
  return pint ? pint[0] / 100 : null;
}
