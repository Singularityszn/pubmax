import { notFound } from "next/navigation";

import { loadAreaLanding } from "@/lib/areaLanding.server";
import { OG_SIZE } from "@/lib/ogBrand";
import { pricedLandingCard } from "@/lib/pricedLandingCard";

export const runtime = "nodejs";
export const alt = "The cheapest pint in this London area. PUBMAXX";
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function Image({ params }: { params: Promise<{ slug: string }> }) {
  const landing = await loadAreaLanding((await params).slug);
  if (!landing) notFound();
  return pricedLandingCard(`Cheapest pints in ${landing.areaName}`, landing);
}
