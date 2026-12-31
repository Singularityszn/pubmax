import { notFound } from "next/navigation";

import { cityLandingTitle } from "@/lib/cityPintLanding";
import { OG_SIZE } from "@/lib/ogBrand";
import { pricedLandingCard } from "@/lib/pricedLandingCard";
import { loadPlaceDrinkLanding } from "@/lib/ukTownPints.server";

export const runtime = "nodejs";
export const alt = "The cheapest pint of this beer in this city or town. PUBMAXX";
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function Image({ params }: { params: Promise<{ city: string; brand: string }> }) {
  const { city, brand } = await params;
  const landing = await loadPlaceDrinkLanding(city, brand);
  if (!landing) notFound();
  return pricedLandingCard(cityLandingTitle(landing), landing);
}
