import type { Metadata } from "next";

import Nearby from "@/components/nearme/Nearby";
import { loadLondonPintPool } from "@/lib/londonPintPool.server";
import { openingPriceEvidence } from "@/lib/mapOpeningPriceEvidence";
import { nearbyPints } from "@/lib/nearbyPints";
import { CENTRAL_PATCH } from "@/lib/nightPatches";
import { readVenueDetailBase } from "@/lib/venueDetailArtifact.server";

export const dynamic = "force-static";
export const revalidate = 300;
export const metadata: Metadata = {
  title: "Nearby pub prices",
  robots: { index: false, follow: true },
};

export default async function NearbyPage() {
  const { venues, digest } = await loadLondonPintPool();
  const venueById = new Map(venues.map((venue) => [venue.id, venue]));
  const initialRows = await Promise.all(nearbyPints(venues, CENTRAL_PATCH).map(async (row) => {
    const venue = venueById.get(row.id);
    if (!venue) return row;
    const detail = await readVenueDetailBase(row.id, venue);
    if (!detail || detail.venue.id !== row.id) return row;
    const evidence = openingPriceEvidence(row.price, detail.venue.prices, digest, detail.priceDatasetDigest ?? "");
    return evidence?.source === row.source && evidence.date === row.observedOn
      ? { ...row, drink: evidence.drink }
      : row;
  }));
  return <Nearby initialRows={initialRows} />;
}
