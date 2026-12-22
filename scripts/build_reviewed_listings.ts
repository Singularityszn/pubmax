import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import { readWorkingTreeCommitSha, requireDataRevision } from "@/lib/dataRevision.mjs";
import { reviewedVenueIds, reviewListings } from "@/lib/reviewedListingRules.server";
import { encodeReviewedListings } from "@/lib/reviewedListings.server";
import { REVIEWED_LISTINGS_FILE } from "@/lib/reviewedListingsFile.mjs";
import { ukPriceBundleRowsByVenue } from "@/lib/ukPriceBundle.server";

async function main() {
  const { status, byVenue } = await ukPriceBundleRowsByVenue();
  if (status !== "ready") throw new Error("reviewed listings: the price bundle could not be read");
  const pubs = Object.fromEntries(await Promise.all(
    [...reviewedVenueIds].sort().map(async (id) => [id, await reviewListings(id, byVenue.get(id) ?? [])] as const),
  ));
  if (!Object.values(pubs).some((pub) => pub?.rows.length)) throw new Error("reviewed listings: no reviewed price was found");
  const revision = requireDataRevision(process.env, { workingTreeSha: readWorkingTreeCommitSha() });
  await mkdir(dirname(REVIEWED_LISTINGS_FILE), { recursive: true });
  await writeFile(REVIEWED_LISTINGS_FILE, encodeReviewedListings(revision, pubs));
}

void main();
