import { buildClock } from "./lib/buildClock.mjs";
import { writeFile } from "node:fs/promises";
import { readWorkingTreeCommitSha, requireDataRevision } from "../lib/dataRevision.mjs";

process.env.NEXT_PUBLIC_SW_VERSION = requireDataRevision(process.env, { workingTreeSha: readWorkingTreeCommitSha() });
process.env.NODE_ENV = "production";
const { prepareLondonMapOpening } = await import("../lib/londonMapOpening.server.ts");
const opening = await prepareLondonMapOpening();
// Only a reproducible build supplies an epoch. Leave the runtime zone
// reader and all observation dates intact.
const data = opening.zonePintIndex && process.env.SOURCE_DATE_EPOCH !== undefined
  ? { ...opening, zonePintIndex: { ...opening.zonePintIndex, computedAt: buildClock().toISOString() } }
  : opening;
const { earlyVenues, ground } = data.openingLayers;
if (ground && process.env.PUBMAX_EARLY_MAP_ENABLED?.trim() !== "0" && !earlyVenues.length) {
  throw new Error("No verified opening pins for the London map.");
}
await writeFile("data/generated/london_map_opening.json", JSON.stringify(data));
console.log("Prepared %d opening pubs for the London map.", earlyVenues.length);

// The map reads this after its pins, to learn which pubs have a drink deal.
const { publishedOffers } = await import("../lib/publishedOffers.ts");
const { untimedDealVenueIds } = await import("../lib/branchSpecialOffers.ts");
const offerIds = [...new Set([...publishedOffers.map((offer) => offer.venueId), ...untimedDealVenueIds])];
await writeFile("public/data/offer_venue_ids.json", JSON.stringify(offerIds));
console.log("Listed %d pubs with a drink deal.", offerIds.length);
