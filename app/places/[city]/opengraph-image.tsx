import { notFound } from "next/navigation";

import { cityLandingTitle } from "@/lib/cityPintLanding";
import { loadCityPintLanding } from "@/lib/cityPintLanding.server";
import { OG_SIZE } from "@/lib/ogBrand";
import { pricedLandingCard } from "@/lib/pricedLandingCard";
import { loadTownPages } from "@/lib/ukTownPints.server";

export const runtime = "nodejs";
export const alt = "The cheapest pint in this UK city or town. PUBMAXX";
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function Image({ params }: { params: Promise<{ city: string }> }) {
  const { city } = await params;
  const landing = (await loadTownPages()).get(city)?.town ?? (await loadCityPintLanding(city))?.city;
  if (!landing) notFound();
  return pricedLandingCard(cityLandingTitle(landing), landing);
}
