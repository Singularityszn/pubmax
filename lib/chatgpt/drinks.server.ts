import "server-only";
import { beerPintServing, isCiderLabel } from "@/lib/beerPintServing";
import { loadRecentCityPintsOrNull } from "@/lib/cheapestHunt.server";
import { CHEAPEST_PINT_WINDOW_MONTHS, recentCheapestPintPrice } from "@/lib/cheapestPintFreshness";
import type { CityConfig } from "@/lib/cities";
import { cityMapShareUrl } from "@/lib/cityMapHref";
import { haversineKm } from "@/lib/haversine";
import { londonDayKey } from "@/lib/londonHour";
import { priceConfidence } from "@/lib/priceConfidence";
import { normalizeDrinkHaystack as normal } from "@/lib/drinkBrands";
import { drinkCategoryFromText } from "@/lib/drinkCategoryFromText";
import { DRINK_SUBTYPES, haystackMatchesSubtype } from "@/lib/drinkSubtypes";
import { DRINK_CATEGORIES, isDemoDrinkProvenance } from "@/lib/drinks";
import { venuePriceUpdatesFor } from "@/lib/priceUpdates.server";
import { namedBundleMenuUpdates } from "@/lib/venuePriceUpdates";
import { isPintServingField, pintObservationTime } from "@/lib/comparablePint.mjs";
import { ukPriceBundleRowsFor } from "@/lib/ukPriceBundle.server";
import { venueMenuForInspector, venueMenuLookupKeys } from "@/lib/venueMenu";
import { NightArchitectError } from "./error";
import { locate, londonMenus, nearbyFrom, resolvePubs, type Location } from "./places.server";
import type { Venue } from "@/lib/venues";

export const site = "https://pubmaxxing.com";
const key = (s: string) => normal(s.replace(/['’]/g, "").replaceAll("&", " and "));

export function identity(pub: Venue) {
  return { id: pub.id, name: pub.name, address: pub.address || null, borough: pub.primaryBorough, url: site + "/pubs/" + encodeURIComponent(pub.id) };
}

async function menu(pub: Venue) {
  const [updates, bundle] = await Promise.all([venuePriceUpdatesFor(venueMenuLookupKeys(pub)), ukPriceBundleRowsFor(pub.id)]);
  if (!updates || bundle.status === "unavailable") throw new Error("Missing price data");
  const additional = namedBundleMenuUpdates(bundle.rows.filter(row => row.lane !== "site-harvest"));
  const prices = venueMenuForInspector(pub, [...updates.drink, ...additional])
    .filter(d => !isDemoDrinkProvenance(d.provenance) && Number.isFinite(d.priceGbp) && d.priceGbp > 0)
    .map(d => ({ drink: d.name, category: String(d.category), priceGbp: d.priceGbp,
      measure: d.servingSize || null, observedAt: d.provenance.observedAt || null }));
  return prices.sort((a,b) => a.priceGbp - b.priceGbp);
}

// Only IDs from the shipped catalogue enter this cache. Never cache a location or a failed read.
const menus = new WeakMap<Venue, ReturnType<typeof menu>>();
export function pricesFor(pub: Venue) {
  const cached = menus.get(pub);
  if (cached) return cached;
  const read = menu(pub).catch(error => { menus.delete(pub); throw error; });
  menus.set(pub, read);
  return read;
}

type Price = Awaited<ReturnType<typeof menu>>[number];

function matches(query: string, serving: "any" | "pint" | undefined) {
  const q = key(query);
  const category = DRINK_CATEGORIES.find(c => q === normal(c) || q === normal(c) + "s");
  const subtype = DRINK_SUBTYPES.find(s => key(s.label) === q);
  const tea = /^(?:(?:green|black|iced|herbal|mint|english breakfast) )?teas?$/.test(q);
  const pint = serving === "pint" || (!serving && drinkCategoryFromText(query) === "beer" && q !== "cider");
  return (p: Price) => {
    const cider = isCiderLabel(p.drink);
    if (q === "cider") return cider && (!pint || isPintServingField(p.measure));
    if (pint && (cider || !beerPintServing(p.category, p.measure, p.drink))) return false;
    if (!query) return true;
    if (category) return category === p.category && !(category === "beer" && cider);
    if (tea) return ["other", "soft-drink", "alcohol-free"].includes(p.category)
      && (" " + key(p.drink)).endsWith(" " + q.replace(/teas$/, "tea"));
    if (q === "espresso" && p.category !== "coffee") return false;
    if (subtype) return p.category === subtype.category && haystackMatchesSubtype(p.drink, subtype);
    return !!q && (" " + key(p.drink) + " ").includes(" " + q + " ");
  };
}

type OfferQuery = Location & { drink?: string; maxPriceGbp?: number; serving?: "any" | "pint"; limit: number };

const pintPrice = matches("", "pint");

function measuredExample(price: Price) {
  if (!price.measure || !price.observedAt) return false;
  if (price.category === "beer") return pintPrice(price);
  if (price.category === "other") return /\btea$/i.test(price.drink);
  return ["coffee", "wine", "cocktail", "soft-drink", "alcohol-free"].includes(price.category);
}

function drinkRequest({ drink, serving }: OfferQuery) {
  const query = key(drink ?? "").replace(/^cheap(?:est)? /, "");
  if (drink && !query) throw new NightArchitectError("Give a drink name or category.");
  const mixed = /^drinks?$/.test(query);
  if (!drink || /^pints?$/.test(query) || (/^beers?$/.test(query) && serving !== "any") || (mixed && serving === "pint")) {
    return { kind: "pints", match: pintPrice };
  }
  if (mixed) return { kind: "examples", match: measuredExample };
  if (serving !== "pint" && /^(?:pot of tea|tea pot)$/.test(query)) {
    const tea = matches("tea", serving);
    return { kind: "menu", match: (p: Price) => tea(p) && p.measure?.toLowerCase() === "pot" };
  }
  const pint = /^pints? of (.+)$/.exec(query);
  return { kind: "menu", match: matches(pint?.[1] ?? query, pint ? "pint" : serving) };
}

async function cityPints(city: CityConfig, { limit, maxPriceGbp = Infinity }: OfferQuery) {
  const ranked = await loadRecentCityPintsOrNull(city.id);
  if (!ranked) throw new Error("City pint ranking unavailable");
  const rows = ranked.filter(row => row.priceGbp <= maxPriceGbp);
  const pubs = [];
  // Some map venues are not public comparison pubs. Never transfer their price to a resolved alias.
  const batchSize = 10;
  for (let start = 0; start < rows.length && pubs.length < limit; start += batchSize) {
    const batch = rows.slice(start, start + batchSize);
    const venues = await resolvePubs(batch.map(row => row.venueId));
    for (const row of batch) {
      const pub = venues.find(venue => venue.id === row.venueId);
      if (!pub) continue;
      pubs.push({
        ...identity(pub), distanceMetres: Math.round(1000 * haversineKm(city.mapView.center, [pub.longitude, pub.latitude])),
        drink: row.drinkLabel ?? null, category: "beer", priceGbp: row.priceGbp,
        measure: row.servingSize ?? null, observedAt: row.observedAt?.slice(0, 10) ?? null,
      });
      if (pubs.length === limit) break;
    }
  }
  return pubs;
}

export async function offers(input: OfferQuery) {
  const { kind, match } = drinkRequest(input);
  const origin = await locate(input);
  const city = kind === "pints" || origin.city?.id === "london" ? origin.city : undefined;
  const now = Date.now();
  const scope = city ? { kind: "city", city: city.displayName, windowMonths: CHEAPEST_PINT_WINDOW_MONTHS,
    basis: kind === "pints" ? "City map pint ranking" : "Public pub menus in London boroughs" }
    : origin.borough ? { kind: "borough", borough: origin.borough } : { kind: "radius", radiusKm: origin.radiusKm };
  const recent = recentCheapestPintPrice(londonDayKey(now));
  const ranked = city && kind === "pints"
    ? await cityPints(city, input)
    : await pricedOffers(city ? await londonMenus(origin) : await nearbyFrom(origin),
      price => (!city || recent(price.observedAt)) && match(price), input.maxPriceGbp);
  const categories = new Set<string>();
  const pubs = [];
  for (const pub of ranked) {
    if (kind === "examples" && categories.has(pub.category)) continue;
    categories.add(pub.category);
    const priceObservedAt = pintObservationTime(pub.observedAt, now);
    pubs.push({ ...pub, confidenceState: priceConfidence({ priceObservedAt }, now).state });
    if (pubs.length === input.limit) break;
  }
  return {
    url: site + cityMapShareUrl(origin.city?.id),
    ...(city?.id === "london" && kind !== "menu" && { guideUrl: site + "/borough" }),
    scope,
    pubs,
    ...(kind === "examples" && pubs.length > 0 && { message: "Menu examples from different pubs, one per category. Serving sizes vary." }),
    ...(!pubs.length && { message: city && kind === "pints" ? "No matching pints in the recent city ranking." : "No matching listed prices here yet." }),
  };
}

export async function pricedOffers(candidates: Awaited<ReturnType<typeof nearbyFrom>>, match = pintPrice, maxPriceGbp = Infinity) {
  const results = await Promise.all(candidates.map(async ({pub, distanceMetres}) => {
    const price = (await pricesFor(pub)).find(p => match(p) && p.priceGbp <= maxPriceGbp);
    return price ? [{ ...identity(pub), distanceMetres, ...price }] : [];
  }));
  return results.flat().sort((a,b) => a.priceGbp - b.priceGbp || a.distanceMetres - b.distanceMetres);
}

export function byName(name: string, pubs: Venue[]) {
  const clean = (s: string) => key(s).replace(/^the /, "");
  return pubs.filter(p => clean(p.name) === clean(name));
}
