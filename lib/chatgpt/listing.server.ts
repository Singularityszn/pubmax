import "server-only";
import { createHash } from "node:crypto";
import { NightArchitectError } from "./error";
import type { PublicPub } from "./server";

export const listingPage = /^(venue-[a-z0-9-]{1,80}):[A-Za-z0-9_-]{22}$/;

// A research page identifies a current published row, never a query or menu offset.
// Re-read the branch before returning it. Any change to the listing invalidates the ID.
export type Listing = Pick<PublicPub["prices"][number], "drink" | "category" | "measure" | "priceGbp" | "observedAt">;
export function listingId(pubId: string, row: Listing) {
  const key = JSON.stringify([pubId, row.drink, row.category, row.measure, row.priceGbp, row.observedAt]);
  return pubId + ":" + createHash("sha256").update(key).digest("base64url").slice(0, 22);
}

export function selectedListing<T extends Listing>(pubId: string, menu: T[], id: string): T {
  const match = menu.find(row => listingId(pubId, row) === id);
  if (!match) throw new NightArchitectError("That listing is unavailable. Search again.");
  return match;
}
