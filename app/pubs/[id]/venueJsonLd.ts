import { CITIES } from "@/lib/cities";
import { cityIdFromVenueId, isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { headlineDrink } from "@/lib/headlineDrink";
import type { ListedBuilding } from "@/lib/heritageListings";
import { pintDisplayName } from "@/lib/pubPintRows";
import { venueAreaLabel } from "@/lib/venueDisplay";
import type { VenueListedPint } from "@/lib/venueListedPint";
import { officialMenuUrl } from "@/lib/venueMenuEnrichment";
import type { Venue } from "@/lib/venues";

const SITE_URL = "https://pubmaxxing.com";

// The region is the city the venue id names. A London id carries no city
// prefix, so the region stays London. A national base id names no city, so
// the region is omitted rather than labelled London.
function venueAddressRegion(venueId: string): string | undefined {
  const cityId = cityIdFromVenueId(venueId);
  if (cityId) return CITIES[cityId].displayName;
  if (isNationalBaseVenueId(venueId)) return undefined;
  return "London";
}

// The listed pint as a line on the pub's menu, the schema.org form for a drink a
// pub sells. Google documents no price for a pub beyond `priceRange`, and its
// Product offers are for the seller's own pages, so neither is used. A pint with
// no recorded name is left out. The caller never passes an estimate.
function listedPintMenu(pint: VenueListedPint | null) {
  const name = pint && headlineDrink(pint.pintName);
  if (!name) return null;
  return {
    "@type": "Menu",
    hasMenuItem: {
      "@type": "MenuItem",
      name: pintDisplayName(name),
      description: "Pint",
      offers: { "@type": "Offer", price: pint.priceGbp.toFixed(2), priceCurrency: "GBP" },
    },
  };
}

// Only pub and bar records receive BarOrPub structured data. An absent kind
// retains the legacy pub interpretation. The schema includes the name,
// coordinates, postal address, and canonical URL. No invented cuisine,
// price range, or rating. lat/lng and the street address are omitted when
// absent. The region is the city the id names. When the pub is on the official
// register (Historic England NHLE) we add a factual `description` + a
// heritage `additionalProperty` carrying the grade + list-entry citation, so
// AI/search engines see the listed-building status straight from the JSON-LD.
export function venueJsonLd(venue: Venue, listed: ListedBuilding | null, listedPint: VenueListedPint | null) {
  const addressRegion = venueAddressRegion(venue.id);
  const menus = [
    venue.menuUrl && venue.menuUrl === officialMenuUrl(venue) ? venue.menuUrl : null,
    listedPintMenu(listedPint),
  ].filter((menu) => menu !== null);
  const hasGeo =
    typeof venue.latitude === "number" && typeof venue.longitude === "number";
  return {
    "@context": "https://schema.org",
    "@type": "BarOrPub",
    name: venue.name,
    url: `${SITE_URL}/pubs/${encodeURIComponent(venue.id)}`,
    ...(menus.length > 0 ? { hasMenu: menus.length === 1 ? menus[0] : menus } : {}),
    ...(listed
      ? {
          description: listed.fact,
          additionalProperty: {
            "@type": "PropertyValue",
            name: "Listed building",
            value: `Grade ${listed.grade}`,
            url: listed.url,
          },
        }
      : {}),
    ...(venue.address || venue.locality || venue.primaryBorough
      ? {
          address: {
            "@type": "PostalAddress",
            ...(venue.address ? { streetAddress: venue.address } : {}),
            ...(venue.locality || venue.primaryBorough
              ? { addressLocality: venueAreaLabel(venue) }
              : {}),
            ...(addressRegion ? { addressRegion } : {}),
            addressCountry: "GB",
          },
        }
      : {}),
    ...(hasGeo
      ? {
          geo: {
            "@type": "GeoCoordinates",
            latitude: venue.latitude,
            longitude: venue.longitude,
          },
        }
      : {}),
  };
}
