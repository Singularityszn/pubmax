import "server-only";

import { promises as fs } from "node:fs";
import { join } from "node:path";

import { PINT_DATASET_FILE } from "@/lib/dataFreshness";
import { VENUE_BRANCHES_FILE } from "@/lib/venueBranchesFile.mjs";
import { omitClosedCuratedVenues } from "@/lib/verifiedClosedPubs";
import { branchDigest, type Branch } from "../scripts/lib/venueBranchIndex";

// The tracing registry includes both files on the routes that read them.
const branchFile = join(/* turbopackIgnore: true */ process.cwd(), VENUE_BRANCHES_FILE);
const sourceFile = join(/* turbopackIgnore: true */ process.cwd(), "public", "data", PINT_DATASET_FILE);

async function loadBranches(): Promise<Branch[] | null> {
  const text = await fs.readFile(/* turbopackIgnore: true */ branchFile, "utf8").catch(() => null);
  if (!text) return null;
  // Check the source bytes without parsing the prices. A source failure must still reach the route.
  const source = await fs.readFile(/* turbopackIgnore: true */ sourceFile);
  try {
    const data = JSON.parse(text);
    if (!Array.isArray(data?.branches) || !data.branches.length) return null;
    return branchDigest(source, data.branches) === data.digest ? data.branches : null;
  } catch {
    return null;
  }
}

let prepared: Promise<Branch[] | null> | undefined;

/** Share the read, but reconsider closures even on a warm server. */
export async function readVenueBranches(): Promise<Branch[] | null> {
  const read = prepared ??= loadBranches();
  let branches: Branch[] | null = null;
  try {
    branches = await read;
  } finally {
    if (!branches && prepared === read) prepared = undefined;
  }
  return branches && omitClosedCuratedVenues(branches);
}
