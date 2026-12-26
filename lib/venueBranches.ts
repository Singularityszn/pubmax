import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import { join } from "node:path";

import { PINT_DATASET_FILE } from "@/lib/dataFreshness";
import { omitClosedCuratedVenues } from "@/lib/verifiedClosedPubs";
import type { Venue } from "@/lib/venues";

type Branch = Pick<Venue, "id" | "locality" | "address">;

function digest(source: string | Buffer, branches: Branch[]): string {
  return createHash("sha256").update(source).update(JSON.stringify(branches)).digest("base64url");
}

export function buildVenueBranches(source: string, venues: readonly Branch[]): string {
  const branches = venues.map(({ id, locality, address }) => ({ id, locality, address }));
  return JSON.stringify({ branches, digest: digest(source, branches) });
}

async function loadBranches(): Promise<Branch[] | null> {
  const root = /* turbopackIgnore: true */ process.cwd();
  const text = await fs.readFile(join(root, "data", "generated", "venue_branches.json"), "utf8").catch(() => null);
  if (!text) return null;
  // Check the source bytes without parsing the prices. A source failure must still reach the route.
  const source = await fs.readFile(join(root, "public", "data", PINT_DATASET_FILE));
  try {
    const data = JSON.parse(text);
    if (!Array.isArray(data?.branches) || !data.branches.length) return null;
    return digest(source, data.branches) === data.digest ? data.branches : null;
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
