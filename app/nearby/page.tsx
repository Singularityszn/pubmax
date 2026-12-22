import type { Metadata } from "next";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import Nearby from "@/components/nearme/Nearby";
import { withLoggedPints } from "@/lib/loggedPints";
import { readLoggedPints } from "@/lib/loggedPints.server";
import { openingPriceEvidence } from "@/lib/mapOpeningPriceEvidence";
import { nearbyPints } from "@/lib/nearbyPints";
import { CENTRAL_PATCH } from "@/lib/nightPatches";
import { rowsFromSlimPayload } from "@/lib/slimPayload";
import { readVenueDetailBase } from "@/lib/venueDetailArtifact.server";
import { omitClosedCuratedVenues } from "@/lib/verifiedClosedPubs";
import type { SlimVenue } from "@/lib/venuesSlim";

export const dynamic = "force-static";
export const revalidate = 300;
export const metadata: Metadata = {
  title: "Nearby pub prices",
  robots: { index: false, follow: true },
};

export default async function NearbyPage() {
  const raw = await readFile(join(process.cwd(), "public", "data", "venues_slim.json"), "utf8");
  const payload = JSON.parse(raw) as { d?: string };
  const listed = omitClosedCuratedVenues((rowsFromSlimPayload(payload) ?? []) as SlimVenue[]);
  // When the logs cannot be read, the listed prices stay.
  const venues = withLoggedPints(listed, await readLoggedPints().catch(() => []));
  const venueById = new Map(venues.map((venue) => [venue.id, venue]));
  const initialRows = await Promise.all(nearbyPints(venues, CENTRAL_PATCH).map(async (row) => {
    const venue = venueById.get(row.id);
    if (!venue) return row;
    const detail = await readVenueDetailBase(row.id, venue);
    if (!detail || detail.venue.id !== row.id) return row;
    const evidence = openingPriceEvidence(row.price, detail.venue.prices, payload.d ?? "", detail.priceDatasetDigest ?? "");
    return evidence?.source === row.source && evidence.date === row.observedOn
      ? { ...row, drink: evidence.drink }
      : row;
  }));
  return <Nearby initialRows={initialRows} />;
}
