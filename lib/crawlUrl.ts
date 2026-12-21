import { planServing, unmatchedPlanServing, type PlanDrink, type PlanServing } from "@/lib/planDrinkServing";
import type { Route } from "next";
import {
  initialFilters,
  NO_PINT_PRICE_CAP,
  type CrawlMode,
  type CrawlStyle,
  type Filters,
} from "@/lib/venues";
import {
  findBrand,
  normalizeBrandQuery,
  parseDrinkCategoryParam,
} from "@/lib/drinkBrands";
import { isMapLensDrinkCategory, type DrinkCategory } from "@/lib/drinks";
import { parseDrinkMaxPence } from "@/lib/pourBudgetFilter";
import { parseDrinkSubtypeParam } from "@/lib/drinkSubtypes";
import { parseZoneParam } from "@/lib/zones";
import { clamp } from "@/lib/mathClamp";
import { cityAwareMapPath } from "@/lib/cityMapHref";
import { cityIdFromVenueId } from "@/lib/cityVenueIds";
import { appliedPintPriceCap } from "@/lib/pintPriceCaps";
import { canonicalBundledVenueId } from "@/lib/bundledVenueAliases";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";

// Alt crawl styles (issue #31): a light "what kind of night" label that rides
// alongside the scoring crawlStyle without touching it. It only shapes copy —
// e.g. a "coffee" crawl calls each stop a "coffee stop" — and the "mocktail"
// style naturally composes with the non-alcoholic filter. "pint" is the
// default (a classic pint crawl), so a plain link stays short.
export type AltCrawlStyle = "pint" | "food" | "coffee" | "mocktail";

export const ALT_CRAWL_STYLES: AltCrawlStyle[] = ["pint", "food", "coffee", "mocktail"];

// Display label for the control chip.
export const altStyleLabels: Record<AltCrawlStyle, string> = {
  pint: "Pint",
  food: "Food",
  coffee: "Coffee",
  mocktail: "Mocktail",
};

// The per-stop noun each style uses in copy ("coffee stop", "food stop", …).
export const altStyleStopNoun: Record<AltCrawlStyle, string> = {
  pint: "pint stop",
  food: "food stop",
  coffee: "coffee stop",
  mocktail: "mocktail stop",
};

// Shareable-crawl URL: capture just enough of PubMap's state that a link
// reproduces the crawl. Kept short + human-ish, e.g.
//   ?mode=build&style=heritage&max=7&stops=6&win=20&pubs=id1,id2&sel=id
// Decode is defensive: unknown/malformed params are ignored, numbers clamp to
// the slider bounds, unknown styles drop. It NEVER throws on bad input.

/** A specific soft drink satisfies zero-proof without widening to all alcohol-free drinks. */
export function generatedMapDrinkLane(context: PlanDrink): DrinkCategory {
  if (context.zeroProof && context.drinkCategory !== "soft-drink") return "alcohol-free";
  return context.drinkCategory ?? "beer";
}

export type UnpricedPlan = boolean | { drinkServing: PlanServing; drinkCategory: DrinkCategory };

/** An alcohol-free request can be tea or water. Generic alcohol-free prices do not identify either. */
export function unpricedPlanDrink(context: PlanDrink): UnpricedPlan {
  if (context.drinkCategory !== "other" && !context.zeroProof && !unmatchedPlanServing(context)) return false;
  const drinkServing = planServing(context.drinkServing);
  return drinkServing ? { drinkServing, drinkCategory: generatedMapDrinkLane(context) } : true;
}

export function appendUnpricedPlanDrink(params: URLSearchParams, category: Filters["drinkCategory"], order: UnpricedPlan) {
  params.set("routeDrink", "other");
  const measured = typeof order === "object" ? order : null;
  const serving = planServing(measured?.drinkServing);
  if (serving) params.set("routeServing", serving);
  const lane = measured?.drinkCategory ?? category;
  if ((lane !== "beer" || serving) && isMapLensDrinkCategory(lane)) params.set("drink", lane);
}

export type CrawlUrlState = {
  /** A mixed order has no matching price. It never becomes a map filter. */
  unpricedPlan?: UnpricedPlan;
  mode: CrawlMode;
  filters: Filters;
  builtIds: string[];
  selectedVenueId: string;
  // Additive (issue #15 story bands): the active story-band id, or "" for none.
  // A bare id like `?band=river-history`; empty is the default so a plain link
  // stays short. Never validated against the band list here (keeps this module
  // decoupled from lib/storyBands) — an unknown id just resolves to no band.
  bandId?: string;
  // Additive (issue #31 alt crawl styles): the "kind of night" label. "pint" is
  // the default and is omitted from the URL; unknown values decode back to pint.
  altStyle?: AltCrawlStyle;
  /** Shareable landmark chapter deep link (`?landmark=big-ben`). */
  landmarkId?: string;
  /** Named curated crawl id (`?crawl=victorian-soho`) for map-first hydration. */
  crawlId?: string;
  /** Exact non-beer budget cap, separate from the pint `max` filter. */
  drinkMaxPence?: number | null;
};

/** Normalize a crawl= param to a slug-ish id (defensive; never throws). */
function normalizeCrawlId(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

// The bounds mirror the sliders in ControlRail.tsx — keep in sync.
const CROSS_STYLES = new Set<CrawlStyle>([
  "balanced",
  "cheapest",
  "heritage",
  "writerTrail",
  "beerGarden",
  "sports",
  "dateNight",
  "noAlcoholFirst",
]);
const MAX_PRICE = { min: 3, max: NO_PINT_PRICE_CAP };
const STOPS = { min: 4, max: 7 };
const WINDOW = { min: 15, max: 30 };

function parseNum(raw: string | null, min: number, max: number): number | undefined {
  if (raw === null) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? clamp(n, min, max) : undefined;
}

function encodeDrinkMax(params: URLSearchParams, category: string | null, pence: number | null | undefined): void {
  if ((category === "wine" || category === "cocktail" || category === "alcohol-free" || category === "coffee") && pence != null) {
    params.set("drinkMax", (pence / 100).toFixed(2));
  }
}

function decodeDrinkMax(params: URLSearchParams, category: string | undefined): number | null | undefined {
  if (category === "wine" || category === "cocktail" || category === "alcohol-free" || category === "coffee") {
    return parseDrinkMaxPence(params.get("drinkMax"));
  }
  return undefined;
}

function encodeDrinkLens(params: URLSearchParams, state: CrawlUrlState) {
  const { filters } = state;
  if (state.unpricedPlan && state.mode === "build" && state.builtIds.length) {
    appendUnpricedPlanDrink(params, filters.drinkCategory, state.unpricedPlan);
    return;
  }
  const drinkCategory = filters.drinkCategory?.trim();
  const encodedCategory =
    drinkCategory && isMapLensDrinkCategory(drinkCategory)
      ? drinkCategory
      : null;
  if (encodedCategory) params.set("drink", encodedCategory);
  const drinkBrand = normalizeBrandQuery(filters.drinkBrand);
  if (drinkBrand && findBrand(drinkBrand)) {
    params.set("brand", drinkBrand);
  }
  // Subtype refinement (`?sub=rum-dark`). Only encoded when it agrees with the
  // encoded category — a subtype without its parent is not a shareable lens.
  const subtype = parseDrinkSubtypeParam(filters.drinkSubtype);
  if (subtype && subtype.category === encodedCategory) {
    params.set("sub", subtype.id);
  }
  if (filters.topShelfOnly && encodedCategory) params.set("topshelf", "1");
  encodeDrinkMax(params, encodedCategory, state.drinkMaxPence);
}

export function appendCrawlStyle(params: URLSearchParams, style?: AltCrawlStyle) {
  if (style && style !== "pint") params.set("alt", style);
  else params.delete("alt");
}

export function encodeCrawl(state: CrawlUrlState): string {
  const { mode, filters, builtIds, selectedVenueId } = state;
  const params = new URLSearchParams();
  // Omit defaults so a fresh /map tab stays `/map` instead of dumping
  // ?mode=suggest&style=balanced&max=7&stops=6&win=20 into the address bar.
  // Share links still round-trip anything that differs from initialFilters.
  if (mode !== "suggest") params.set("mode", mode);
  if (filters.crawlStyle !== initialFilters.crawlStyle) {
    params.set("style", filters.crawlStyle);
  }
  if (filters.maxPrice !== initialFilters.maxPrice) {
    params.set("max", String(filters.maxPrice));
  }
  if (filters.stopCount !== initialFilters.stopCount) {
    params.set("stops", String(filters.stopCount));
  }
  if (filters.routeWindow !== initialFilters.routeWindow) {
    params.set("win", String(filters.routeWindow));
  }
  // Only the "on" case is encoded — off is the default, so a bare link stays short.
  if (filters.requirePintDrops) params.set("drops", "1");
  if (filters.requireNonAlcoholic) params.set("low", "1");
  if (filters.requireCocktails) params.set("cocktails", "1");
  if (filters.requireFood) params.set("food", "1");
  // The beer-garden feature filter, so /gardens can open the map with it on.
  if (filters.requireBeerGarden) params.set("garden", "1");
  if (filters.query.trim()) params.set("q", filters.query.trim());
  encodeDrinkLens(params, state);
  // Zone lens: only a concrete 1–6 zone is encoded ("" / "all" is the default).
  const zone = parseZoneParam(filters.zone);
  if (zone !== null && zone !== "all") params.set("zone", String(zone));
  if (builtIds.length) params.set("pubs", builtIds.join(","));
  if (selectedVenueId) params.set("sel", selectedVenueId);
  // Only encode a band when one is active — off is the default.
  if (state.bandId) params.set("band", state.bandId);
  if (state.landmarkId) params.set("landmark", state.landmarkId);
  // Only encode an alt style when it isn't the default "pint".
  appendCrawlStyle(params, state.altStyle);
  if (state.crawlId) params.set("crawl", state.crawlId);
  return params.toString();
}

// Deep link to /map that hydrates a WHOLE ordered crawl in build mode — the
// locked plan page (components/plan/PlanRoute.tsx) uses it to send the ordered
// stop list to the map, where the road-following crawl route draws. Emits
// `/map?mode=build&pubs=<ordered ids>` (defaults are omitted, so nothing else
// clutters the link). Other cities use their own map path. A closed pub is left
// out, because the map no longer has it. Returns null for fewer than two open
// stops or a mixed-city list, which cannot describe one walk.
export function buildCrawlMapHref(
  venueIds: string[],
  context?: PlanDrink | null,
): Route | null {
  const ids = venueIds.filter((id) => id && !isVerifiedClosedVenue(id));
  const first = ids[0];
  if (!first || ids.length < 2) return null;
  const city = cityIdFromVenueId(first) ?? "london";
  if (ids.some((id) => (cityIdFromVenueId(id) ?? "london") !== city)) return null;
  const lane = context && generatedMapDrinkLane(context);
  return cityAwareMapPath(city, encodeCrawl({
    mode: "build",
    unpricedPlan: context ? unpricedPlanDrink(context) : false,
    filters: lane && lane !== "other" && lane !== "beer" ? { ...initialFilters, drinkCategory: lane } : initialFilters,
    builtIds: ids,
    selectedVenueId: "",
  }));
}

// Returns only the keys present + valid in the URL, so callers can spread over
// their defaults. Filters come back as a Partial too (merge onto initialFilters).
// Discover → map drink deep-links (`?drink=` / `?brand=` from exploreHref),
// plus the second-level `?sub=` refinement and the `?topshelf=1` lens.
//   low-no / non-alcoholic → requireNonAlcoholic (+ mocktail alt style)
//   cocktail → requireCocktails + drinkCategory
//   wine/vodka/gin/… → drinkCategory (+ optional drinkBrand / drinkSubtype)
// `cocktails=1` alone lights the cocktail lens when `drink=` is absent; an
// explicit `drink=` category always wins. Mutates `filters` in place and
// returns true when the link asked for the mocktail alt style.
function decodeDrinkLens(params: URLSearchParams, filters: Partial<Filters>): boolean {
  let mocktail = false;
  const cocktailsFlag = params.get("cocktails") === "1";
  if (cocktailsFlag) filters.requireCocktails = true;

  const drinkRaw = params.get("drink")?.trim().toLowerCase() ?? "";
  if (drinkRaw === "low-no" || drinkRaw === "non-alcoholic") {
    filters.requireNonAlcoholic = true;
    mocktail = true;
  } else {
    const drinkCategory = parseDrinkCategoryParam(drinkRaw);
    if (drinkCategory) {
      // Lens via drinkCategory only — do NOT also set filters.query to the
      // category label. That AND'd with drinkCategory and dropped slim pins
      // whose wine/gin hints don't appear in name/searchText (false negatives).
      filters.drinkCategory = drinkCategory;
      if (drinkCategory === "cocktail") filters.requireCocktails = true;
    } else if (cocktailsFlag && !(params.get("mode") === "build" && params.get("pubs"))) {
      filters.drinkCategory = "cocktail";
    }
  }

  const brandRaw = normalizeBrandQuery(params.get("brand"));
  const brandHit = brandRaw ? findBrand(brandRaw) : null;
  if (brandHit) {
    filters.drinkBrand = brandHit.brand.id;
    // Brand implies its category when drink= was omitted or mismatched.
    if (!filters.drinkCategory) filters.drinkCategory = brandHit.category;
    if (brandHit.category === "cocktail") filters.requireCocktails = true;
  }

  // A subtype always arrives WITH its parent category — when `drink=` was
  // omitted the subtype supplies it, so a bare `/map?sub=whisky-japanese`
  // still lights the whisky lens rather than filtering against no family at
  // all. A subtype that contradicts an explicit `drink=` is dropped.
  const subtype = parseDrinkSubtypeParam(params.get("sub"));
  if (subtype && (!filters.drinkCategory || filters.drinkCategory === subtype.category)) {
    filters.drinkSubtype = subtype.id;
    filters.drinkCategory = subtype.category;
    if (subtype.category === "cocktail") filters.requireCocktails = true;
  }

  if (params.get("topshelf") === "1" && filters.drinkCategory) {
    filters.topShelfOnly = true;
  }
  return mocktail;
}

export function decodeCrawl(
  params: URLSearchParams,
): Partial<Omit<CrawlUrlState, "filters">> & { filters?: Partial<Filters> } {
  const out: Partial<Omit<CrawlUrlState, "filters">> & { filters?: Partial<Filters> } = {};

  const mode = params.get("mode");
  if (mode === "suggest" || mode === "build") out.mode = mode;

  const filters: Partial<Filters> = {};
  const style = params.get("style");
  if (style && CROSS_STYLES.has(style as CrawlStyle)) filters.crawlStyle = style as CrawlStyle;
  const max = parseNum(params.get("max"), MAX_PRICE.min, MAX_PRICE.max);
  // An old link may carry any figure ("max=6.25"); the map applies the shared
  // cap the controls print (lib/pintPriceCaps.ts).
  if (max !== undefined) filters.maxPrice = appliedPintPriceCap(max);
  const stops = parseNum(params.get("stops"), STOPS.min, STOPS.max);
  if (stops !== undefined) filters.stopCount = Math.round(stops);
  const win = parseNum(params.get("win"), WINDOW.min, WINDOW.max);
  if (win !== undefined) filters.routeWindow = win;
  // Only "1" turns it on; any other/absent value leaves it at the default (off).
  if (params.get("drops") === "1") filters.requirePintDrops = true;
  if (params.get("low") === "1") filters.requireNonAlcoholic = true;
  if (params.get("food") === "1") filters.requireFood = true;
  if (params.get("garden") === "1") filters.requireBeerGarden = true;
  const q = params.get("q")?.trim();
  if (q) filters.query = q.slice(0, 80);

  if (decodeDrinkLens(params, filters)) out.altStyle = "mocktail";
  const drinkMaxPence = decodeDrinkMax(params, filters.drinkCategory);
  if (drinkMaxPence !== undefined) out.drinkMaxPence = drinkMaxPence;

  // Zone lens deep-link (?zone=3). Only a valid 1–6 zone sets the filter.
  const zone = parseZoneParam(params.get("zone"));
  if (zone !== null && zone !== "all") filters.zone = String(zone);

  if (Object.keys(filters).length) out.filters = filters;

  const pubs = params.get("pubs");
  if (pubs) {
    const ids = pubs.split(",").map((id) => id.trim()).filter(Boolean);
    if (ids.length) out.builtIds = ids;
    if (ids.length && out.mode === "build" && params.get("routeDrink") === "other") {
      const drinkServing = planServing(params.get("routeServing"));
      out.unpricedPlan = drinkServing
        ? { drinkServing, drinkCategory: parseDrinkCategoryParam(params.get("drink")) ?? "other" }
        : true;
    }
  }

  const sel = params.get("sel");
  if (sel) out.selectedVenueId = sel;

  const band = params.get("band");
  if (band) out.bandId = band.trim();

  const landmark = params.get("landmark");
  if (landmark) out.landmarkId = landmark.trim();

  const crawl = params.get("crawl");
  if (crawl) {
    const crawlId = normalizeCrawlId(crawl);
    if (crawlId) out.crawlId = crawlId;
  }

  const alt = params.get("alt");
  if (alt && ALT_CRAWL_STYLES.includes(alt as AltCrawlStyle)) {
    out.altStyle = alt as AltCrawlStyle;
  }

  return out;
}

/** Whether a pub that a link names has closed. An old link can hold an id that has since moved. */
export function isClosedLinkedStop(id: string): boolean {
  return isVerifiedClosedVenue(canonicalBundledVenueId(id));
}

// Convenience: fold a decoded URL onto the app defaults into full initial state.
// A pub that closed after the link was made is no stop: `closedStops` keeps its
// id so the map can name it. A link with no open pub left is no crawl at all.
export function seedCrawlState(search: string): {
  closedStops?: string[];
  unpricedPlan?: UnpricedPlan;
  mode: CrawlMode;
  filters: Filters;
  builtIds: string[];
  selectedVenueId: string;
  bandId: string;
  altStyle: AltCrawlStyle;
  landmarkId: string;
  crawlId: string;
  drinkMaxPence: number | null;
} {
  const decoded = decodeCrawl(new URLSearchParams(search));
  const linkedStops = decoded.builtIds ?? [];
  const closedStops = linkedStops.filter(isClosedLinkedStop);
  const builtIds = linkedStops.filter((id) => !closedStops.includes(id));
  const crawlClosed = closedStops.length > 0 && builtIds.length === 0;
  return {
    ...(closedStops.length > 0 ? { closedStops } : {}),
    ...(decoded.unpricedPlan && !crawlClosed ? { unpricedPlan: decoded.unpricedPlan } : {}),
    mode: crawlClosed ? "suggest" : decoded.mode ?? "suggest",
    filters: { ...initialFilters, ...decoded.filters },
    builtIds,
    selectedVenueId: decoded.selectedVenueId ?? "",
    bandId: decoded.bandId ?? "",
    altStyle: decoded.altStyle ?? "pint",
    landmarkId: decoded.landmarkId ?? "",
    crawlId: decoded.crawlId ?? "",
    drinkMaxPence: decoded.drinkMaxPence ?? null,
  };
}
