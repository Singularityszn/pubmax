import "server-only";

import { promises as fs } from "node:fs";
import path from "node:path";

import { buildGuinnessZeroLanding, type GuinnessZeroLanding, type GuinnessZeroPub } from "@/lib/guinnessZero";
import { londonDayKey } from "@/lib/londonHour";
import { MAP_DATA_REVISION } from "@/lib/mapDataRevision";
import { REGIONAL_PRICE_WINDOW_DAYS, regionalWindowFirstDay } from "@/lib/regionalPubPints.server";
import { readableVenueAddress } from "@/lib/venueDisplay";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";

/** Today's page from the file scripts/build_guinness_zero.ts prepared, or null below its floor. */
export async function loadGuinnessZeroLanding(now = Date.now()): Promise<GuinnessZeroLanding | null> {
  const production = process.env.NODE_ENV === "production";
  const file = path.join(process.cwd(), "data", "generated", "guinness_zero.json");
  const raw = await fs.readFile(file, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (production || error.code !== "ENOENT") throw error;
    return null;
  });
  if (raw === null) return null;
  const { revision, towns, pubs } = JSON.parse(raw) as { revision: string; towns: string[]; pubs: GuinnessZeroPub[] };
  if (production && revision !== MAP_DATA_REVISION) throw new Error("guinness zero: run npm run build:guinness-zero for this revision");
  const today = londonDayKey(now);
  const firstDay = regionalWindowFirstDay(now, REGIONAL_PRICE_WINDOW_DAYS);
  return buildGuinnessZeroLanding(pubs.flatMap((pub) => {
    const prices = pub.prices.filter(({ observedOn }) => observedOn >= firstDay && observedOn <= today);
    if (prices.length === 0 || isVerifiedClosedVenue(pub.id)) return [];
    return [{ ...pub, address: pub.address ? readableVenueAddress(pub.address) : null, prices }];
  }), towns);
}
