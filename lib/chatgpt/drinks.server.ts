import "server-only";
import { beerPintServing, isCiderLabel } from "@/lib/beerPintServing";
import { normalizeDrinkHaystack as normal } from "@/lib/drinkBrands";
import { drinkCategoryFromText } from "@/lib/drinkCategoryFromText";
import { DRINK_SUBTYPES, haystackMatchesSubtype } from "@/lib/drinkSubtypes";
import { DRINK_CATEGORIES, isDemoDrinkProvenance } from "@/lib/drinks";
import { venuePriceUpdatesFor } from "@/lib/priceUpdates.server";
import { namedBundleMenuUpdates } from "@/lib/venuePriceUpdates";
import { isPintServingField } from "@/lib/comparablePint.mjs";
import { ukPriceBundleRowsFor } from "@/lib/ukPriceBundle.server";
import { venueMenuForInspector, venueMenuLookupKeys } from "@/lib/venueMenu";
import { nearby, type Location } from "./places.server";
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
  const pint = serving === "pint" || (!serving && drinkCategoryFromText(query) === "beer" && q !== "cider");
  return (p: Price) => {
    const cider = isCiderLabel(p.drink);
    if (q === "cider") return cider && (!pint || isPintServingField(p.measure));
    if (pint && (cider || !beerPintServing(p.category, p.measure, p.drink))) return false;
    if (!query) return true;
    if (category) return category === p.category && !(category === "beer" && cider);
    if (subtype) return p.category === subtype.category && haystackMatchesSubtype(p.drink, subtype);
    return !!q && (" " + key(p.drink) + " ").includes(" " + q + " ");
  };
}

export async function offers(input: Location & { drink?: string; maxPriceGbp?: number; serving?: "any" | "pint" }) {
  const match = matches(input.drink ?? "", input.serving);
  const candidates = await nearby(input);
  return pricedOffers(candidates, match, input.maxPriceGbp);
}

export async function pricedOffers(candidates: Awaited<ReturnType<typeof nearby>>, match = matches("", "pint"), maxPriceGbp = Infinity) {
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
