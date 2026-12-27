import { createHash } from "node:crypto";

import { reviewedVenueAddressInputs } from "@/lib/curatedVenueName.mjs";
import type { Venue } from "@/lib/venues";

export type Branch = Pick<Venue, "id" | "locality" | "address">;

export function branchDigest(source: string | Buffer, branches: Branch[]): string {
  return createHash("sha256")
    .update(source)
    .update(reviewedVenueAddressInputs())
    .update(JSON.stringify(branches))
    .digest("base64url");
}

export function buildVenueBranches(source: string, venues: readonly Branch[]): string {
  const branches = venues.map(({ id, locality, address }) => ({ id, locality, address }));
  return JSON.stringify({ branches, digest: branchDigest(source, branches) });
}
