import { notFound } from "next/navigation";

import { cityLandingTitle } from "@/lib/cityPintLanding";
import { loadCityDrinkLanding } from "@/lib/cityPintLanding.server";
import { OG_SIZE } from "@/lib/ogBrand";
import { pricedLandingCard } from "@/lib/pricedLandingCard";

export const runtime = "nodejs";
export const alt = "The cheapest pint of this beer in this UK city. PUBMAXX";
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function Image({ params }: { params: Promise<{ city: string; brand: string }> }) {
  const { city, brand } = await params;
  const landing = await loadCityDrinkLanding(city, brand);
  if (!landing) notFound();
  return pricedLandingCard(cityLandingTitle(landing), landing);
}
