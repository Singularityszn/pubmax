import { COMMUNITY_PROVISIONAL_SHORT_NOTE } from "@/lib/communityPrice";
import { priceBand, priceBandAreaForVenue, priceBandClass, type PriceBand } from "@/lib/priceBand";
import { hasPintPriceSemantics, type Venue } from "@/lib/venues";
import { proxiedVenueImageUrlAtWidth } from "@/lib/venueImages";
import {
  drinkLensUnknownSentence,
  type CategoryPriceIndexStatus,
  type MapLensPrice,
} from "@/lib/mapExperienceLens";
import {
  isPubVenueKind,
  venueKindLabel,
} from "@/lib/venueKindFilters";
import type { FailedHoverImage } from "./types";
import type { VenueSignal } from "@/lib/venueSignal";

const HOVER_DETAIL_CACHE_LIMIT = 24;
export const HOVER_CARD_VIEWPORT_GUTTER_PX = 16;
export const HOVER_CARD_WIDTH_PX = 292;
export const HOVER_CARD_HEIGHT_PX = 138;
export const HOVER_CARD_MIN_TOP_PX = 84;
export const HOVER_CARD_X_OFFSET_PX = 18;
export const HOVER_CARD_Y_OFFSET_PX = -30;

export function withBoundedHoverDetailCache(
  details: Map<string, Venue | null>,
  id: string,
  venue: Venue | null,
): Map<string, Venue | null> {
  const next = new Map(details);
  next.delete(id);
  next.set(id, venue);
  while (next.size > HOVER_DETAIL_CACHE_LIMIT) {
    const oldestId = next.keys().next().value;
    if (oldestId === undefined) break;
    next.delete(oldestId);
  }
  return next;
}

export function hoverImageUrlFor(
  hoverDetail: Venue | null | undefined,
  failedImage: FailedHoverImage | null,
  hoveredVenueId: string | null,
): string {
  // The photo box is 72px square, so the narrowest width is already sharp at 2x.
  const src = proxiedVenueImageUrlAtWidth(hoverDetail?.imageUrl ?? "", 384);
  if (failedImage?.venueId === hoveredVenueId && failedImage.url === src) return "";
  return src;
}

/** The band a beer lens figure wears; a wine or a cocktail is not measured against pint terciles. */
function lensBandFor(lensPrice: MapLensPrice): PriceBand | null {
  return lensPrice.category === "beer"
    ? priceBand(lensPrice.priceGbp, priceBandAreaForVenue(lensPrice.venueId))
    : null;
}

/** The band a pub's pint figure wears, read in the pub's own city. */
function pintBandFor(
  price: number | null,
  mapVenue: Venue | undefined,
  hoverDetail: Venue | null | undefined,
): PriceBand | null {
  const venue = hoverDetail ?? mapVenue;
  return priceBand(price, priceBandAreaForVenue(venue?.id, venue));
}

/** The class the hover card's figure wears, or nothing for an unbanded one. */
export function hoverPriceBandClass(copy: Pick<HoverCardCopy, "priceBand">): string | undefined {
  return priceBandClass(copy.priceBand) || undefined;
}

export type HoverCardCopy = {
  venueTypeLabel: string;
  price: number | null;
  /** The price BAND the figure wears (lib/priceBand.ts); null for a non-pint figure. */
  priceBand: PriceBand | null;
  priceSuffix: string;
  availabilityNote: string;
  detailLabel: string;
  /** The provisional mark explained, or "" when the pin wears no badge. */
  pendingNote: string;
};

function experienceHoverCardCopy(
  kind: Venue["kind"],
  venueTypeLabel: string,
  experiencePrice: MapLensPrice | null,
  lensNoun: string | null,
  lensStatus: CategoryPriceIndexStatus,
): HoverCardCopy {
  if (experiencePrice === null) {
    const noun = lensNoun?.trim() || null;
    return {
      venueTypeLabel,
      price: null,
      priceBand: null,
      priceSuffix: noun ? `for ${noun}` : "for this view",
      availabilityNote: noun
        ? drinkLensUnknownSentence(noun, lensStatus)
        : "No price logged for this view",
      detailLabel: isPubVenueKind(kind) ? "pub detail" : "venue detail",
      pendingNote: "",
    };
  }
  return {
    venueTypeLabel,
    price: experiencePrice.priceGbp,
    priceBand: lensBandFor(experiencePrice),
    priceSuffix: experiencePrice.categoryLabel,
    availabilityNote: "",
    detailLabel: isPubVenueKind(kind) ? "pub detail" : "venue detail",
    pendingNote: "",
  };
}

export function hoverCardCopy(
  mapVenue: Venue | undefined,
  signal: VenueSignal | undefined,
  hoverDetail: Venue | null | undefined,
  // Whether this pin is wearing the provisional badge. Only a pub can: the
  // badge is about a pint report, and the price line above it is untouched
  // either way — the note explains the DOT, it never explains the price.
  provisional = false,
  // Undefined means ordinary map. Null means an experience view with no price.
  experiencePrice: MapLensPrice | null | undefined = undefined,
  // What the active lens is called inside a sentence, and how complete its
  // cross-venue read was. This card is the only per-pin price line a desktop
  // reader gets, so it owes the same three findings every other surface tells:
  // an unread or truncated index may not settle as "none logged here".
  lensNoun: string | null = null,
  lensStatus: CategoryPriceIndexStatus = "ready",
): HoverCardCopy {
  const kind = hoverDetail?.kind ?? mapVenue?.kind;
  const venueTypeLabel = venueKindLabel(kind);
  if (experiencePrice !== undefined) {
    return experienceHoverCardCopy(
      kind,
      venueTypeLabel,
      experiencePrice,
      lensNoun,
      lensStatus,
    );
  }
  if (hasPintPriceSemantics(hoverDetail ?? mapVenue ?? {})) {
    const price = signal?.latestContributorPrice ?? mapVenue?.latestContributorPrice ??
      mapVenue?.cheapestPrice ?? hoverDetail?.cheapestPrice ?? null;
    return {
      venueTypeLabel,
      price,
      priceBand: pintBandFor(price, mapVenue, hoverDetail),
      priceSuffix: "cheapest pint",
      availabilityNote: price === null ? "Tap for detail" : "",
      detailLabel: isPubVenueKind(kind) ? "pub detail" : "venue detail",
      pendingNote: provisional && isPubVenueKind(kind) ? COMMUNITY_PROVISIONAL_SHORT_NOTE : "",
    };
  }

  const price =
    hoverDetail?.cheapestPrice ?? mapVenue?.cheapestPrice ?? null;
  const anchorLabel =
    hoverDetail?.anchorLabel ?? mapVenue?.anchorLabel;
  return {
    venueTypeLabel,
    price,
    // An anchor is a cocktail or a course, never a pint, so it wears no band.
    priceBand: null,
    priceSuffix:
      anchorLabel ??
      (kind === "bar" ? "cocktail anchor" : "large doner anchor"),
    availabilityNote: "",
    detailLabel: "venue detail",
    pendingNote: "",
  };
}
