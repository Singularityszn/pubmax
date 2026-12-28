import DrinkBrandPlacePage, {
  drinkBrandPlaceMetadata,
  drinkBrandPlaceStaticParams,
  type DrinkBrandPlaceParams,
} from "@/components/drinks/DrinkBrandPlacePage";
import DrinkCategoryLandingPage, { drinkCategoryMetadata } from "@/components/drinks/DrinkCategoryLandingPage";
import { loadDrinkCategoryBoroughLandings, loadDrinkCategoryLanding } from "@/lib/drinkCategoryLanding.server";

// Prerendered with no per-request read, like /area/[slug]/drink/[brand]
// (proxy.ts CDN_CACHED_DOCUMENT_ROUTES). Only a published pair renders.
export const dynamic = "force-static";
export const revalidate = 3600;
export const dynamicParams = false;

export async function generateStaticParams() {
  const [beers, drinks] = await Promise.all([drinkBrandPlaceStaticParams("borough"), loadDrinkCategoryBoroughLandings()]);
  return [...beers, ...drinks.map((landing) => ({ slug: landing.place!.slug, brand: landing.page.slug }))];
}

// A drink that is not a pint (wine) shares this address with the beers.
async function category({ params }: DrinkBrandPlaceParams) {
  const { slug, brand } = await params;
  return loadDrinkCategoryLanding(brand, slug);
}

export async function generateMetadata(props: DrinkBrandPlaceParams) {
  const landing = await category(props);
  return landing ? drinkCategoryMetadata(landing) : drinkBrandPlaceMetadata("borough", props);
}

export default async function Page(props: DrinkBrandPlaceParams) {
  const landing = await category(props);
  return landing ? <DrinkCategoryLandingPage landing={landing} /> : <DrinkBrandPlacePage kind="borough" {...props} />;
}
