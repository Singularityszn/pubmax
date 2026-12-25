import { getCity, type CityId } from "@/lib/cities";
import { isPubVenueKind } from "@/lib/venueKindFilters";
import type { VenueKind } from "@/lib/venues";

// Mobile-first tabs regroup the panel's long vertical scroll into thumb-friendly
// sections (most PUBMAXXERs are on a phone while travelling). The labels follow
// the mobile product contract while retaining stable internal keys/URLs.
//
// FOUR TABS, ONE ROW: Overview, Prices, Menu and Lore. The photo wall lives
// at the foot of Overview, Ask lives inside Lore, and the getting-home card
// lives inside Overview beside getting there.
export type TabKey = "overview" | "pints" | "menu" | "story";

/** A section a caller may ask the sheet to open on: a tab, or the getting-home fold. */
export type VenueTabRequest = TabKey | "getting-home";

export const BASE_TABS: { key: TabKey; label: string }[] = [
  { key: "overview", label: "Overview" },
  // `pints` holds the price story and the Pint Drop door, so it reads Prices;
  // `story` holds the heritage, the visit reports and Ask, so it reads Lore.
  // The keys stay, because URLs and deep links carry them.
  { key: "pints", label: "Prices" },
  { key: "menu", label: "Menu" },
  { key: "story", label: "Lore" },
];

export const DEFAULT_TAB: TabKey = "overview";

const TAB_KEYS = new Set<string>(BASE_TABS.map((tab) => tab.key));

/**
 * The tab that carries a requested section for this kind of venue. Unknown or
 * empty lands on Overview, and so do the photo wall and Prices on a venue that
 * has no Prices tab.
 */
export function resolveVenueTab(request: string, kind: VenueKind | undefined): TabKey {
  if (request === "getting-home") return "overview";
  if (request === "pints" && !isPubVenueKind(kind)) return DEFAULT_TAB;
  return TAB_KEYS.has(request) ? (request as TabKey) : DEFAULT_TAB;
}

/**
 * The getting-home section's name. London's card is branded "Last Pint", but a
 * section named only "Pint" collides with Pint Drops, so it names the transport
 * mode; the card keeps the branded copy inside.
 */
export function gettingHomeLabel(cityId: CityId): string {
  const city = getCity(cityId);
  return city.lastRideLabel === "Last Pint" ? "Last train" : city.lastRideLabel;
}

export function tabsForVenue(kind: VenueKind | undefined): { key: TabKey; label: string }[] {
  return BASE_TABS.filter((tab) => tab.key !== "pints" || isPubVenueKind(kind));
}
