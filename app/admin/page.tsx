import type { Metadata } from "next";
import { headers } from "next/headers";
import { unauthorized } from "next/navigation";

import { canOpenAdminDocument } from "@/lib/adminAuth";
import { getCity } from "@/lib/cities";
import { readCityVenueIndex } from "@/lib/venueIndex";
import { isVerifiedClosedCuratedVenue } from "@/lib/verifiedClosedPubs";

import AdminClient from "./AdminClient";
import { accountActivityMetrics } from "@/lib/accountActivity.server";

// Server shell for /admin so the route carries real metadata (the client
// component can't export it). This is the token-gated moderator console, so it
// is noindex, follow:false — it must never surface in search.
export const metadata: Metadata = {
  title: "Admin",
  description: "Moderator console for PUBMAXX.",
  robots: { index: false, follow: false },
};

export default async function AdminPage() {
  const headerList = await headers();
  if (!canOpenAdminDocument(headerList)) {
    unauthorized();
  }
  // Map search omits closed pubs. Historical London reports still need their names.
  const [activityMetrics, london] = await Promise.all([
    accountActivityMetrics(),
    readCityVenueIndex(getCity("london")),
  ]);
  const closedVenueNames: [string, string][] = [];
  for (const [id, { venue }] of london ?? []) {
    if (isVerifiedClosedCuratedVenue(id)) closedVenueNames.push([id, venue.name]);
  }
  return <AdminClient activityMetrics={activityMetrics} closedVenueNames={closedVenueNames} />;
}
