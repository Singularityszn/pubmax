import "server-only";

import { promises as fs } from "fs";
import path from "path";

import { log } from "@/lib/log";
import { MAP_DATA_REVISION } from "@/lib/mapDataRevision";
import { REVIEWED_LISTINGS_FILE } from "@/lib/reviewedListingsFile.mjs";
import { ukPriceBundleRowsByVenue } from "@/lib/ukPriceBundle.server";

/** The positions of a pub's reviewed rows among its bundle rows. */
export type ReviewedPub = { rows: number[]; guinnessReadOnly?: true };
type ReviewedPubs = Readonly<Record<string, ReviewedPub | undefined>>;

let prepared: Promise<ReviewedPubs | null> | undefined;

/** The answers the build worked out, or null where no production build made them. */
async function readPrepared(): Promise<ReviewedPubs | null> {
  if (process.env.NODE_ENV !== "production") return null;
  try {
    const raw = await fs.readFile(path.join(/* turbopackIgnore: true */ process.cwd(), REVIEWED_LISTINGS_FILE), "utf8");
    const { revision, pubs } = JSON.parse(raw) as { revision: string; pubs: ReviewedPubs };
    if (revision !== MAP_DATA_REVISION) throw new Error("prepared for another revision");
    return pubs;
  } catch (error) {
    log("error", "reviewed_listings.prepared_unread", { error: error instanceof Error ? error.message : String(error) });
    return null;
  }
}

/** One pub's reviewed listings, or undefined when no reviewed source names it. */
export async function reviewedListingsFor(venueId: string): Promise<ReviewedPub | undefined> {
  const pubs = await (prepared ??= readPrepared());
  if (pubs) return Object.hasOwn(pubs, venueId) ? pubs[venueId] : undefined;
  const { reviewListings } = await import("@/lib/reviewedListingRules.server");
  return reviewListings(venueId, (await ukPriceBundleRowsByVenue()).byVenue.get(venueId) ?? []);
}
