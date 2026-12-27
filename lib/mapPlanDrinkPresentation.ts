import { currencyForVenueId } from "@/lib/formatGbp";
import { formatObservedDate } from "@/lib/dataFreshnessFormat";
import { findBrand } from "@/lib/drinkBrands";
import { parseDrinkSubtypeParam } from "@/lib/drinkSubtypes";
import { categoryLabel, isMapLensDrinkCategory, type DrinkCategory } from "@/lib/drinks";
import { withoutSearchDrinkWords } from "@/lib/mapSearchView";
import { drinkLensPriceNoun, drinkLensUnknownRowLabel, trustedDrinkLensPrices, type CategoryPriceIndexStatus, type MapLensPrice } from "@/lib/mapExperienceLens";
import { applyDrinkLane, DEFAULT_DRINK_LANE, filtersForPintBrand } from "@/lib/drinkLanes";
import { planBeerById, selectedPlanBeer } from "@/lib/planDrinkServing";
import { selectedDrinkPriceDescription, selectedDrinkPriceEvidenceForPrice } from "@/lib/planSelectedDrinkPriceEvidence";
import { formatPrice, type Filters } from "@/lib/venues";
import type { InferredNightContext, NightContext } from "@/lib/nightPlanning";
import { appendCrawlStyle, appendUnpricedPlanDrink, generatedMapDrinkLane, type AltCrawlStyle, type UnpricedPlan } from "@/lib/crawlUrl";
import type { CommunityPrice } from "@/lib/communityPrice";

export type MapPlanDrinkSelection = Pick<Filters, "drinkCategory" | "drinkSubtype" | "drinkBrand">
  & Partial<Pick<Filters, "topShelfOnly" | "requireCocktails">>
  & { unpricedPlan?: UnpricedPlan };

export type MapPlanDrinkPresentation = {
  category: DrinkCategory;
  label: string;
  priceNoun: string;
  stopNoun: string;
  refined: boolean;
  beerId?: string;
};

export function planDrinkCategoryForAltStyle(style: AltCrawlStyle): DrinkCategory | null {
  if (style === "pint") return "beer";
  if (style === "coffee") return "coffee";
  if (style === "mocktail") return "alcohol-free";
  return "beer";
}

export function routeDrinkPricesForCategory(
  category: DrinkCategory | null,
  mapCategory: DrinkCategory | null,
  mapPrices: ReadonlyMap<string, MapLensPrice> | null,
  rows: ReadonlyMap<string, readonly CommunityPrice[]>,
): ReadonlyMap<string, MapLensPrice> | null {
  if (!category) return null;
  if (category === mapCategory && mapPrices) return mapPrices;
  return trustedDrinkLensPrices(rows, category);
}

function listedMenuPricePence(
  presentation: MapPlanDrinkPresentation,
  price: MapLensPrice | undefined,
): number | null {
  if (
    presentation.refined || price?.source !== "listed-menu" ||
    price.category !== presentation.category || !price.drinkLabel?.trim() ||
    !price.sourceUrl || !Number.isFinite(Date.parse(price.observedAt ?? "")) ||
    !Number.isFinite(price.priceGbp) || price.priceGbp <= 0
  ) return null;
  try {
    if (new URL(price.sourceUrl).protocol !== "https:") return null;
  } catch {
    return null;
  }
  return Math.round(price.priceGbp * 100);
}

export function mapPlanDrinkPricePence(
  presentation: MapPlanDrinkPresentation,
  venueId: string,
  prices?: ReadonlyMap<string, MapLensPrice> | null,
): number | null {
  if (presentation.category === "other") return null;
  const price = prices?.get(venueId);
  if (price?.venueId !== venueId || price.category !== presentation.category) return null;
  if (presentation.refined) {
    // Only the map's exact pint index carries a beer id. Category reports cannot price a brand.
    if (!presentation.beerId || price.beerId !== presentation.beerId || price.source !== "listed-menu"
      || price.servingSize !== "pint" || !Number.isFinite(price.priceGbp) || price.priceGbp <= 0) return null;
    return Math.round(price.priceGbp * 100);
  }
  // A community report without a serving belongs on its stop only.
  return listedMenuPricePence(presentation, price);
}

/** Subtype labels that lead with a place or product name keep their capitals. */
const PROPER_NAME_SUBTYPES: ReadonlySet<string> = new Set([
  "whisky-irish",
  "whisky-japanese",
  "whisky-scotch",
  "gin-london-dry",
  "gin-old-tom",
  "soft-drink-coke-zero",
  "soft-drink-diet-coke",
  "soft-drink-pepsi-max",
  "soft-drink-diet-pepsi",
]);

/** The unrefined Beer lane keeps the existing pint presentation. */
export function mapPlanDrinkPresentation(
  selection?: MapPlanDrinkSelection,
): MapPlanDrinkPresentation | null {
  if (!selection) return null;
  if (selection.unpricedPlan) {
    const measured = typeof selection.unpricedPlan === "object" ? selection.unpricedPlan : null;
    const lane = measured?.drinkCategory ?? selection.drinkCategory;
    const category = (measured || lane !== "beer") && isMapLensDrinkCategory(lane) ? lane : null;
    const serving = measured?.drinkServing;
    const measure = serving === "half" ? "half pint" : serving && serving !== "other" ? serving : null;
    const name = category ? categoryLabel(category) : "Drinks";
    const label = measure ? `${name} · ${measure}` : name;
    const noun = category ? drinkLensPriceNoun(category) : "drink";
    const stopNoun = `${noun} stop`;
    return { category: "other", label, priceNoun: "drink", stopNoun, refined: false };
  }
  const category = !selection.drinkCategory ? "beer" : isMapLensDrinkCategory(selection.drinkCategory) ? selection.drinkCategory : "other";
  const refined = category === "other" || Boolean(selection.drinkSubtype || selection.drinkBrand || selection.topShelfOnly);
  if (category === "beer" && !refined) return null;
  const subtype = parseDrinkSubtypeParam(selection.drinkSubtype, category);
  const brand = findBrand(selection.drinkBrand);
  const ownBrand = brand?.category === category ? brand.brand.label : null;
  const common = subtype?.longLabel ?? categoryLabel(category);
  const proper = ownBrand ?? (subtype && PROPER_NAME_SUBTYPES.has(subtype.id) ? subtype.longLabel : null);
  const noun = proper ?? sentenceCaseNoun(common);
  const label = selection.topShelfOnly ? `Top shelf ${noun}` : ownBrand ?? common;
  const priceNoun = drinkLensPriceNoun(category);
  const stopNoun = !refined ? priceNoun : selection.topShelfOnly ? `top shelf ${noun}` : noun;
  const beer = category === "beer" && ownBrand && !selection.drinkSubtype && !selection.topShelfOnly
    ? planBeerById(selection.drinkBrand) : undefined;
  return { category, label, priceNoun, stopNoun: `${stopNoun} stop`, refined, ...(beer ? { beerId: beer.id } : {}) };
}

/** Lower a common noun mid-sentence, but keep acronyms such as IPA. */
function sentenceCaseNoun(noun: string): string {
  return /^[A-Z]{2}/.test(noun) ? noun : noun.charAt(0).toLowerCase() + noun.slice(1);
}

export function mapPlanDrinkPriceDescription(
  presentation: MapPlanDrinkPresentation,
  venueId: string,
  prices?: ReadonlyMap<string, MapLensPrice> | null,
  status: CategoryPriceIndexStatus = "idle",
): string {
  if (presentation.category === "other") return "Drink prices unknown. Ask at the bar.";
  if (presentation.refined) {
    const pence = mapPlanDrinkPricePence(presentation, venueId, prices);
    if (pence !== null) return `${presentation.label} ${formatPrice(pence / 100, currencyForVenueId(venueId))} · pint`;
    if (presentation.beerId && (status === "loading" || status === "degraded")) {
      return drinkLensUnknownRowLabel(presentation.label, status);
    }
    return `${presentation.label} price unknown here. Ask at the bar.`;
  }
  const price = prices?.get(venueId);
  const evidence = price?.venueId === venueId
    ? selectedDrinkPriceEvidenceForPrice(price, { drinkCategory: presentation.category, zeroProof: false })
    : null;
  if (evidence) {
    const description = selectedDrinkPriceDescription(evidence, venueId);
    if (description) return description;
  }
  if (price?.venueId === venueId && price.observedAt && listedMenuPricePence(presentation, price) !== null) {
    const serving = price.servingSize?.trim();
    const date = formatObservedDate(new Date(price.observedAt));
    return `${price.drinkLabel} ${formatPrice(price.priceGbp, currencyForVenueId(venueId))}. ${serving ? `${serving} · ` : ""}${date}.`;
  }
  return drinkLensUnknownRowLabel(presentation.priceNoun, status);
}

export function filtersForGeneratedPlan(current: Filters, context: NightContext): Filters {
  const beer = selectedPlanBeer(context);
  if (beer) return filtersForPintBrand(current, beer.id);
  const lane = generatedMapDrinkLane(context);
  return applyDrinkLane({ ...current, query: withoutSearchDrinkWords(current.query) },
    lane === "other" ? DEFAULT_DRINK_LANE : lane, { clearRefinements: true });
}

export function mapPlanDrinkDefaultContext(
  selection: MapPlanDrinkSelection | undefined,
  inferred: InferredNightContext,
  zeroProof: boolean,
): Partial<NightContext> {
  if (zeroProof || inferred.context.zeroProof || inferred.reasons.some((reason) => reason.field === "drinkCategory")) return {};
  const drink = mapPlanDrinkPresentation(selection);
  if (!drink) return {};
  if (drink.category === "other") throw new Error("Choose a drink on the map or name one in your request.");
  if (drink.beerId) return { drinkCategory: "beer", beerId: drink.beerId };
  if (drink.refined) {
    const choices = [
      selection?.drinkBrand ? "the brand" : null,
      selection?.drinkSubtype ? "the style" : null,
      selection?.topShelfOnly ? "Top shelf" : null,
    ].filter(Boolean).join(" and ");
    throw new Error(`The planner cannot match ${drink.label} yet. Turn off ${choices} on the map, or name a different drink.`);
  }
  return drink.category === "alcohol-free" ? { zeroProof: true } : { drinkCategory: drink.category };
}

/** Share only closed taxonomy values that agree with the selected category. */
export function appendMapPlanDrinkSelection(
  params: URLSearchParams,
  selection?: MapPlanDrinkSelection,
): void {
  if (!selection) return;
  if (selection.requireCocktails) params.set("cocktails", "1");
  else if (selection.requireCocktails === false) params.delete("cocktails");
  if (selection.unpricedPlan) {
    appendUnpricedPlanDrink(params, selection.drinkCategory, selection.unpricedPlan);
    return;
  }
  const category = selection.drinkCategory || "beer";
  if (!isMapLensDrinkCategory(category)) return;
  const subtype = parseDrinkSubtypeParam(selection.drinkSubtype, category);
  const brand = findBrand(selection.drinkBrand);
  if (selection.drinkCategory || subtype || brand?.category === category || selection.topShelfOnly) params.set("drink", category);
  if (subtype) params.set("sub", subtype.id);
  if (brand?.category === category) params.set("brand", brand.brand.id);
  if (selection.topShelfOnly) params.set("topshelf", "1");
}

const MAP_PLAN_DRINK_PARAMS = ["drink", "sub", "brand", "topshelf", "routeDrink", "routeServing"] as const;

/** A page link that carries the plan's drink while a view holds the map's drink down. */
export function linkWithMapPlanDrinkSelection(
  href: string,
  selection: MapPlanDrinkSelection | null | undefined,
  stopIds?: readonly string[],
  searchQuery?: string,
  altStyle?: AltCrawlStyle,
): string {
  const url = new URL(href);
  appendCrawlStyle(url.searchParams, altStyle);
  if (stopIds?.length) {
    const pubs = stopIds.join(",");
    if (selection?.unpricedPlan || url.searchParams.get("pubs") !== pubs) url.searchParams.delete("crawl");
    url.searchParams.set("mode", "build");
    url.searchParams.set("pubs", pubs);
    const query = withoutSearchDrinkWords(searchQuery ?? url.searchParams.get("q") ?? "");
    if (query) url.searchParams.set("q", query);
    else url.searchParams.delete("q");
    if (selection?.unpricedPlan || url.searchParams.get("drink") !== selection?.drinkCategory) url.searchParams.delete("drinkMax");
  }
  for (const key of MAP_PLAN_DRINK_PARAMS) url.searchParams.delete(key);
  if (selection) appendMapPlanDrinkSelection(url.searchParams, selection);
  return url.toString();
}
