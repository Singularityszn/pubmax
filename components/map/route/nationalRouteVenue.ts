import { currencyForVenueId, poundFigureFor } from "@/lib/formatGbp";
import { pinPriceStack } from "@/lib/mapPinPrice";
import { slimVenueToPin } from "@/lib/slimPins";
import type { UkBasePub } from "@/lib/ukBasePubs";
import type { VenueSignal } from "@/lib/venueSignal";
import type { Venue } from "@/lib/venues";

type RouteVenue = Venue & { routePint?: UkBasePub["listedPint"] };

export function nationalRouteVenue(pub: UkBasePub): RouteVenue {
  const { id, name, lat, lng, kind, address, listedPint } = pub;
  const ireland = currencyForVenueId(id) === "EUR";
  // This same object feeds pound-only map features. Keep the euro quote on the route.
  const venue = slimVenueToPin({
    id, name, lat, lng, kind, borough: "", locality: address.trim() || (ireland ? "Ireland" : "United Kingdom"),
    cheapestPrice: listedPint ? poundFigureFor(id, listedPint[0] / 100) : null,
    priceObservedAt: listedPint?.[1],
  });
  return { ...venue, address, ...(ireland && listedPint ? { routePint: listedPint } : {}) };
}

export function routePintPrice(venue: RouteVenue, signal?: VenueSignal): number | null {
  if (currencyForVenueId(venue.id) === "EUR") return venue.routePint ? venue.routePint[0] / 100 : null;
  return pinPriceStack(venue, signal, null, null).sourcedPrice;
}
