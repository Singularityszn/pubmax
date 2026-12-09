import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { loadVibesListing } from "@/lib/vibesListing.server";
import ListingPage from "./ListingPage";

export const runtime = "nodejs";
export const metadata: Metadata = {
  title: "A night at the pub",
  robots: { index: false, follow: false },
};

export default async function Page({ params, searchParams }: {
  params: Promise<{ listingId: string }>;
  searchParams: Promise<{ at?: string | string[]; on?: string | string[] }>;
}) {
  const [{ listingId }, { at, on }] = await Promise.all([params, searchParams]);
  if (Array.isArray(at) || Array.isArray(on)) notFound();
  const listing = await loadVibesListing(listingId, { at, on });
  if (!listing) notFound();
  return <ListingPage listing={listing} />;
}
