import "server-only";

import { promises as fs } from "fs";
import path from "path";
import { crc32 } from "zlib";

import { log } from "@/lib/log";
import { REVIEWED_LISTINGS_FILE } from "@/lib/reviewedListingsFile.mjs";
import { ukPriceBundleRowsByVenue } from "@/lib/ukPriceBundle.server";

/** The positions of a pub's reviewed rows among its bundle rows. */
export type ReviewedPub = { rows: number[]; guinnessReadOnly?: true };
type ReviewedPubs = Readonly<Record<string, ReviewedPub | undefined>>;

/** The file's text. The checksum covers every position, because a wrong one names an unreviewed price. */
export function encodeReviewedListings(revision: string, pubs: ReviewedPubs): string {
  const body = JSON.stringify(pubs);
  return JSON.stringify({ revision, checksum: crc32(body), body });
}

export function decodeReviewedListings(raw: string, expectedRevision: string): ReviewedPubs {
  const { revision, checksum, body } = JSON.parse(raw) as { revision: string; checksum: number; body: string };
  if (revision !== expectedRevision) throw new Error("prepared for another revision");
  if (crc32(body) !== checksum) throw new Error("damaged");
  return JSON.parse(body) as ReviewedPubs;
}

let prepared: Promise<ReviewedPubs | null> | undefined;

/** The answers the build worked out, or null where no production build made them. */
async function readPrepared(): Promise<ReviewedPubs | null> {
  if (process.env.NODE_ENV !== "production") return null;
  try {
    // Builders import this module before Next names the revision, which the import below needs.
    const { MAP_DATA_REVISION } = await import("@/lib/mapDataRevision");
    const raw = await fs.readFile(path.join(/* turbopackIgnore: true */ process.cwd(), REVIEWED_LISTINGS_FILE), "utf8");
    return decodeReviewedListings(raw, MAP_DATA_REVISION);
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
