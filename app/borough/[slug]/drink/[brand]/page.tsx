import DrinkBrandPlacePage, {
  drinkBrandPlaceMetadata,
  drinkBrandPlaceStaticParams,
  type DrinkBrandPlaceParams,
} from "@/components/drinks/DrinkBrandPlacePage";

// Prerendered with no per-request read, like /area/[slug]/drink/[brand]
// (proxy.ts CDN_CACHED_DOCUMENT_ROUTES). Only a published pair renders.
export const dynamic = "force-static";
export const revalidate = 3600;
export const dynamicParams = false;

export function generateStaticParams() {
  return drinkBrandPlaceStaticParams("borough");
}

export function generateMetadata(props: DrinkBrandPlaceParams) {
  return drinkBrandPlaceMetadata("borough", props);
}

export default function Page(props: DrinkBrandPlaceParams) {
  return <DrinkBrandPlacePage kind="borough" {...props} />;
}
