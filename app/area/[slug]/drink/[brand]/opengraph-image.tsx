import { notFound } from "next/navigation";

import { loadDrinkBrandAreaLanding } from "@/lib/drinkBrandAreaLanding.server";
import { OG_SIZE } from "@/lib/ogBrand";
import { pricedLandingCard } from "@/lib/pricedLandingCard";

export const runtime = "nodejs";
export const alt = "London brand pint prices by area. PUBMAXX";
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function Image({ params }: { params: Promise<{ slug: string; brand: string }> }) {
  const { slug, brand } = await params;
  const landing = await loadDrinkBrandAreaLanding(slug, brand);
  if (!landing) notFound();
  return pricedLandingCard(`Cheapest ${landing.brandLabel} pints in ${landing.areaName}`, landing);
}
