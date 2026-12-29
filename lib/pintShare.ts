// ONE HONEST SHARE MOMENT: a listed pint and its pub.
//
// Product owner, Oct 2026 UX audit (P2-C). A reader looking at a cheap listed
// pint (the top answer on /near, the price block of a pub's own sheet) gets
// one quiet "Share this pint" action. What it shares, and what the link
// preview draws, is decided HERE and nowhere else, so the message and the
// card cannot tell two stories about one pint.
//
// THREE RULES.
//   1. SHARE ELIGIBILITY REQUIRES INTERNAL SOURCE AND DATE EVIDENCE. `pintShareFrom`
//      answers null unless it holds a positive price, a named publisher AND the
//      day that publisher's row was read. No share is offered on null. Nothing
//      here invents either half.
//   2. THE CARD READS THE PINT, NEVER THE LINK. The share URL carries the venue
//      id and a card flag, never a price: a figure in a query string is a
//      figure anybody can type. The card route draws the price that the map
//      and the pub page show (`readVenuePintDisplays`), or no figure for an
//      estimate.
//   3. THIS IS A PUB'S CARD, NOT THE HOMEPAGE'S. The homepage share card holds
//      no figure of its own (docs/rules/app-landing-city-and-listing-pages.md);
//      that rule is about the invite preview and is untouched by this one.
//
// Pure and client-safe: no React, no fs, no store.

import type { Metadata, Route } from "next";

import { cityAwareMapPath } from "@/lib/cityMapHref";
import { cityIdFromVenueId } from "@/lib/cityVenueIds";
import { currencyForVenueId, formatMoney } from "@/lib/formatGbp";
import { formatTrustDate } from "@/lib/trustPill";

/** The query key that asks the document for a pint card. */
export const PINT_SHARE_CARD_PARAM = "card";
/** Its one value. Any other value is no card at all. */
export const PINT_SHARE_CARD_VALUE = "pint";

/** The action's words, said once. */
export const PINT_SHARE_LABEL = "Share this pint";

export type PintShareInput = {
  venueId: string | null | undefined;
  name: string | null | undefined;
  area?: string | null;
  priceGbp: number | null | undefined;
  /** Publisher label of the row carrying this exact figure. */
  publisher: string | null | undefined;
  /** ISO instant that row was last read at its source. */
  observedAt: string | null | undefined;
};

export type PintShare = {
  drinkLabel?: string;
  venueId: string;
  name: string;
  area: string | null;
  priceGbp: number;
  publisher: string;
  /**
   * "2 Oct 2026" in London time: the publisher row's own read, never a
   * collection day. This evidence remains internal to the share object.
   */
  readDay: string;
};

function clean(value: string | null | undefined): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

/**
 * The share a pint has earned, or null. Null whenever any of the price, the
 * publisher or the read day is missing or unreadable: a price without its
 * source and day is not shared, and a source without a price is nothing to
 * share.
 */
export function pintShareFrom(input: PintShareInput): PintShare | null {
  const venueId = clean(input.venueId);
  const name = clean(input.name);
  const publisher = clean(input.publisher);
  const price = input.priceGbp;
  if (!venueId || !name || !publisher) return null;
  if (typeof price !== "number" || !Number.isFinite(price) || price <= 0) return null;
  const readMs = input.observedAt ? Date.parse(input.observedAt) : Number.NaN;
  if (!Number.isFinite(readMs)) return null;
  const area = clean(input.area) || null;
  return {
    venueId,
    name,
    area,
    priceGbp: price,
    publisher,
    readDay: formatTrustDate(readMs),
  };
}

/** "£2.99 a pint at The Crosse Keys." */
export function buildPintShareText(share: PintShare): string {
  const pint = share.drinkLabel ? `a pint of ${share.drinkLabel}` : "a pint";
  return `${formatMoney(share.priceGbp, currencyForVenueId(share.venueId))} ${pint} at ${share.name}.`;
}

/** The pub page can show a pint before the interactive map loads. */
export function pintShareUrl(venueId: string): Route {
  return `/pubs/${encodeURIComponent(venueId)}?${PINT_SHARE_CARD_PARAM}=${PINT_SHARE_CARD_VALUE}` as Route;
}

function legacyPintMapUrl(venueId: string): Route {
  return cityAwareMapPath(
    cityIdFromVenueId(venueId),
    `sel=${encodeURIComponent(venueId)}&${PINT_SHARE_CARD_PARAM}=${PINT_SHARE_CARD_VALUE}`,
  );
}

/**
 * The card image a pint share link previews. The id is all it is told. Apps
 * keep a picture by its address. Raise `v` when the pictures they hold are wrong.
 */
export function pintShareCardImageUrl(venueId: string): string {
  return `/api/pint-card?v=3&venue=${encodeURIComponent(venueId)}`;
}

/** Whether a query asks for a pint card, and for which venue. */
export function pintShareCardVenue(
  card: string | null | undefined,
  sel: string | null | undefined,
): string | null {
  if (clean(card).toLowerCase() !== PINT_SHARE_CARD_VALUE) return null;
  const id = clean(sel);
  return id || null;
}

/** Existing map links keep their preview without loading the venue packs. */
export function pintShareMetadata(venueId: string, pub?: { name: string }): Metadata {
  const url = pub ? pintShareUrl(venueId) : legacyPintMapUrl(venueId);
  const title = pub ? `A pint at ${pub.name}` : "A pint on the PUBMAXX map";
  const description = pub
    ? "See the price and get directions to the pub."
    : "The price and the pub. Open it on the PUBMAXX map.";
  const image = pintShareCardImageUrl(venueId);
  return {
    title,
    description,
    openGraph: {
      title,
      description,
      type: "website",
      url,
      images: [{ url: image, width: 1200, height: 630, alt: title }],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [image],
    },
  };
}
