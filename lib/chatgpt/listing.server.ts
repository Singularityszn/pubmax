import "server-only";
import { createHash } from "node:crypto";
import { loadRecentCityPintsOrNull } from "@/lib/cheapestHunt.server";
import { parseCityId, type CityId } from "@/lib/cities";
import { PRODUCTION_SITE_ORIGIN } from "@/lib/siteUrlConfig.mjs";
import { tonightCheapPintHref, type TonightCheapPint } from "@/lib/tonightCheapPints";
import { NightArchitectError } from "./error";
import type { PublicPub } from "./server";

export const listingPage = /^(venue-[a-z0-9-]{1,80}):(?:([a-z]{1,10}):)?[A-Za-z0-9_-]{22}$/;

// A research page identifies a current published row, never a query or menu offset.
// Re-read the branch before returning it. Any change to the listing invalidates the ID.
export type Listing = Pick<PublicPub["prices"][number], "drink" | "category" | "measure" | "priceGbp" | "observedAt">;
export function listingId(pubId: string, row: Listing, city?: CityId) {
  const key = JSON.stringify([pubId, row.drink, row.category, row.measure, row.priceGbp, row.observedAt]);
  return pubId + ":" + (city ? city + ":" : "") + createHash("sha256").update(key).digest("base64url").slice(0, 22);
}

export type MapEvidence = { evidence?: "city-map"; mapUrl?: string };

// City rankings are a separate source. Never substitute a menu pint from the same pub.
export function rankedPint(row: TonightCheapPint) {
  return {
    evidence: "city-map" as const, mapUrl: PRODUCTION_SITE_ORIGIN + tonightCheapPintHref(row),
    drink: row.drinkLabel ?? "Pint", category: "beer", priceGbp: row.priceGbp,
    measure: row.servingSize ?? null, observedAt: row.observedAt?.slice(0, 10) ?? null,
  };
}

export function menuUnavailable(pub: PublicPub) {
  return pub.priceReads?.bundle === "unavailable" || pub.priceReads?.updates === "unavailable";
}

export async function selectedPub(pub: PublicPub, id?: string): Promise<PublicPub> {
  if (!id) return pub;
  const cityName = listingPage.exec(id)?.[2];
  if (cityName) {
    const city = parseCityId(cityName);
    if (city) {
      const row = (await loadRecentCityPintsOrNull(city))?.find(pint => pint.venueId === pub.id);
      if (row && listingId(pub.id, rankedPint(row), city) === id) {
        return { ...pub, prices: [{ ...rankedPint(row), listingId: id, status: "recorded", publisher: null }] };
      }
    }
  } else {
    if (menuUnavailable(pub)) return { ...pub, prices: [] };
    const match = pub.prices.find(row => row.status === "recorded" && listingId(pub.id, row) === id);
    if (match) return { ...pub, prices: [{ ...match, listingId: id }] };
  }
  throw new NightArchitectError("That listing is unavailable. Search again.");
}

export function publicPrice(price: PublicPub["prices"][number] | null | undefined) {
  if (!price) return null;
  const { evidence, mapUrl, listingId, drink, category, priceGbp, observedAt, status, computedAt, basis } = price;
  return { evidence, mapUrl, listingId, drink, category, measure: price.measure ?? null, priceGbp, observedAt, status, computedAt, basis };
}
