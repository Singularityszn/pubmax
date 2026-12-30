import "server-only";
import { createHash } from "node:crypto";
import { loadRecentCityPintsOrNull } from "@/lib/cheapestHunt.server";
import { parseCityId, type CityId } from "@/lib/cities";
import type { TonightCheapPint } from "@/lib/tonightCheapPints";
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

// City rankings are a separate source. Never substitute a menu pint from the same pub.
export function rankedPint(row: TonightCheapPint) {
  return {
    drink: row.drinkLabel ?? "Pint", category: "beer", priceGbp: row.priceGbp,
    measure: row.servingSize ?? null, observedAt: row.observedAt?.slice(0, 10) ?? null,
  };
}

export async function selectedListing(pubId: string, menu: Listing[], id: string): Promise<Listing> {
  const cityName = listingPage.exec(id)?.[2];
  if (cityName) {
    const city = parseCityId(cityName);
    if (city) {
      const row = (await loadRecentCityPintsOrNull(city))?.find(pint => pint.venueId === pubId);
      if (row && listingId(pubId, rankedPint(row), city) === id) return rankedPint(row);
    }
  } else {
    const match = menu.find(row => listingId(pubId, row) === id);
    if (match) return match;
  }
  throw new NightArchitectError("That listing is unavailable. Search again.");
}
