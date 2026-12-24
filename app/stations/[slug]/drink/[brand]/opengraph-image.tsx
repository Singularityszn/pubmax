import { notFound } from "next/navigation";

import { drinkBrandPlaceTitle } from "@/lib/drinkBrandPlaceLanding";
import { loadDrinkBrandPlaceLanding } from "@/lib/drinkBrandPlaceLanding.server";
import { OG_SIZE } from "@/lib/ogBrand";
import { pricedLandingCard } from "@/lib/pricedLandingCard";

export const runtime = "nodejs";
export const alt = "The cheapest pint of this beer near this London station. PUBMAXX";
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function Image({ params }: { params: Promise<{ slug: string; brand: string }> }) {
  const { slug, brand } = await params;
  const landing = await loadDrinkBrandPlaceLanding("station", slug, brand);
  if (!landing) notFound();
  return pricedLandingCard(drinkBrandPlaceTitle(landing), landing);
}
