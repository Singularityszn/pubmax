import "server-only";
import { beerPintServing, isCiderLabel } from "@/lib/beerPintServing";
import { loadRecentCityPintsOrNull } from "@/lib/cheapestHunt.server";
import { CHEAPEST_PINT_WINDOW_MONTHS, recentCheapestPintPrice } from "@/lib/cheapestPintFreshness";
import type { CityConfig } from "@/lib/cities";
import { cityMapShareUrl } from "@/lib/cityMapHref";
import { haversineKm } from "@/lib/haversine";
import { londonDayKey } from "@/lib/londonHour";
import { priceConfidence } from "@/lib/priceConfidence";
import { brandsForCategory, haystackMatchesBrand, normalizeDrinkHaystack as normal } from "@/lib/drinkBrands";
import { drinkCategoryFromText, drinkKeywordSpans } from "@/lib/drinkCategoryFromText";
import { measureFromServingSize } from "@/lib/drinkMeasure";
import type { DrinkPriceUpdate } from "@/lib/drinkPriceUpdates";
import { DRINK_SUBTYPES, drinkSubtypeFromText, haystackMatchesSubtype } from "@/lib/drinkSubtypes";
import { DRINK_CATEGORIES, isDemoDrinkProvenance } from "@/lib/drinks";
import { genuineTeaListing } from "@/lib/genuineTea";
import { venuePriceUpdatesFor } from "@/lib/priceUpdates.server";
import { namedBundleMenuUpdates, venueDisplayMenuUpdates } from "@/lib/venuePriceUpdates";
import { isPintServingField as isPintOrDispenseField, pintObservationTime } from "@/lib/comparablePint.mjs";
import { ukPriceBundleRowsFor } from "@/lib/ukPriceBundle.server";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { venueMenuForInspector, venueMenuLookupKeys } from "@/lib/venueMenu";
import { listingId, rankedPint, type MapEvidence } from "./listing.server";
import { NightArchitectError } from "./error";
import { locatePriceSearch, londonMenus, nearbyFrom, resolvePubs, type Location } from "./places.server";
import type { Venue } from "@/lib/venues";

export const site = "https://pubmaxxing.com";
const key = (s: string) => normal(s.replace(/['’]/g, "").replaceAll("&", " and "));

function americanoColour(label: string) {
  const name = label.replace(/ v$/, "");
  return /^(black|white) americano$/.exec(name)?.[1] ?? /^americano (black|white)$/.exec(name)?.[1];
}

export function identity(pub: Venue) {
  return { id: pub.id, name: pub.name, address: pub.address || null, borough: pub.primaryBorough, url: site + "/pubs/" + encodeURIComponent(pub.id) };
}

async function menu(pub: Venue) {
  const [updates, bundle] = await Promise.all([venuePriceUpdatesFor(venueMenuLookupKeys(pub)), ukPriceBundleRowsFor(pub.id)]);
  if (!updates || bundle.status === "unavailable") throw new Error("Missing price data");
  return listedMenu(pub, updates.drink, bundle.rows);
}

export function listedMenu(pub: Venue, updates: readonly DrinkPriceUpdate[], rows: readonly UkPriceBundleRow[]) {
  const additional = namedBundleMenuUpdates(rows.filter(row => row.lane !== "site-harvest"));
  // A pub's own menu can file a hot tea under coffee. Read it as tea under the same menu checks.
  const teaFiledAsCoffee = venueDisplayMenuUpdates(rows.flatMap(row =>
    row.lane === "site-harvest" && row.category === "coffee" && !row.menuOnly && row.priceColumn === undefined &&
      genuineTeaListing(row) ? [{ ...row, category: "other" }] : []));
  const prices = venueMenuForInspector(pub, [...updates, ...additional, ...teaFiledAsCoffee])
    .filter(d => !isDemoDrinkProvenance(d.provenance) && Number.isFinite(d.priceGbp) && d.priceGbp > 0)
    .map(d => ({ drink: d.name, category: String(d.category), priceGbp: d.priceGbp,
      measure: d.servingSize || null, observedAt: d.provenance.observedAt || null }));
  return prices.sort((a,b) => a.priceGbp - b.priceGbp);
}

// Only IDs from the shipped catalogue enter this cache. Never cache a location or a failed read.
const menus = new WeakMap<Venue, ReturnType<typeof menu>>();
function pricesFor(pub: Venue) {
  const cached = menus.get(pub);
  if (cached) return cached;
  const read = menu(pub).catch(error => { menus.delete(pub); throw error; });
  menus.set(pub, read);
  return read;
}

type Price = Awaited<ReturnType<typeof menu>>[number];

function explicitlyZero(price: Price) {
  return price.category === "alcohol-free" && /(?<![\d.,])0(?:[.,]0+\b|\s*%)/.test(price.drink);
}

function zeroAlcoholMatch(q: string, pint: boolean) {
  const name = /^(?:alcohol free|non alcoholic|zero proof|zero alcohol|zero|0(?: 0+)?) (.+)$/.exec(q)?.[1]
    ?? /^(.+) (?:zero|0(?: 0+)?)$/.exec(q)?.[1];
  const genericBeer = !!name && /^(?:beers?|lagers?|pints?)$/.test(name);
  if (q !== "alcohol free" && !genericBeer && !(name && drinkSubtypeFromText(name, "beer"))) return;
  const requirePint = pint || name === "pint" || name === "pints";
  return (price: Price) => {
    if (!explicitlyZero(price) || (requirePint && !isPintServingField(price.measure))) return false;
    if (!name) return true;
    if (!genericBeer) return (" " + key(price.drink) + " ").includes(" " + name + " ");
    const style = drinkSubtypeFromText(price.drink, "beer");
    return name.startsWith("lager") ? style?.id === "beer-lager" : !!style && style.id !== "beer-cider";
  };
}

const teaName = /^(?:(?:green|black|iced|herbal|mint|english breakfast) )?teas?$/i;
const softDrink = /^(?:milk|milkshake|water|tonic|ginger ale|elderflower|cordial|cream soda)$/;

function matches(query: string, serving: "any" | "pint" | undefined) {
  const q = key(query);
  const zero = zeroAlcoholMatch(q, serving === "pint");
  if (zero) return zero;
  const category = DRINK_CATEGORIES.find(c => q === normal(c) || q === normal(c) + "s");
  const subtype = DRINK_SUBTYPES.find(s => key(s.label) === q);
  const americano = americanoColour(q);
  const tea = teaName.test(q);
  const requested = softDrink.test(q) ? "soft-drink" : category ?? subtype?.category ?? drinkCategoryFromText(query);
  const pint = serving === "pint" || (!serving && requested === "beer" && q !== "cider");
  const nonBeer = requested === "soft-drink" || requested === "alcohol-free" || requested === "coffee";
  return (p: Price) => {
    if (tea || q === "cider" || q === "hot chocolate") {
      if (pint && !isPintServingField(p.measure)) return false;
      return tea ? teaPrice(p, q) : drinkGroup(p) === q;
    }
    const cider = isCiderLabel(p.drink);
    if (nonBeer && p.category !== requested) return false;
    if (pint && (nonBeer ? !isPintServingField(p.measure) : cider || !beerPintServing(p.category, p.measure, p.drink))) return false;
    if (!query) return true;
    if (!category && p.category === "soft-drink" && onlyPartOfMix(p.drink, q)) return false;
    if (category) return category === p.category && !(category === "beer" && cider);
    if (subtype) return p.category === subtype.category && haystackMatchesSubtype(p.drink, subtype);
    const name = key(p.drink);
    if (americano && p.category === "coffee" && americanoColour(name) === americano) return true;
    return !!q && (" " + name + " ").includes(" " + q + " ");
  };
}

const menuBrands = DRINK_CATEGORIES.flatMap(brandsForCategory);
const mixSeparator = /[&+]|\b(?:and|with)\b/i;

function onlyPartOfMix(label: string, query: string) {
  if (!mixSeparator.test(label) || key(label) === query) return false;
  const parts = label.split(mixSeparator).map(key).filter(Boolean);
  if (parts.length < 2) return false;
  // A separately named mixer can accompany a spirit outside our brand list.
  if (parts.includes(query)) return true;
  const drinks = parts.filter(part =>
    drinkKeywordSpans(part).some(span => span.end === part.length)
    || /\b(?:cordial|oj|tonic|water|mixer|spirit|liqueur)$/.test(part)
    || menuBrands.some(brand => haystackMatchesBrand(part, brand)));
  return drinks.length > 1;
}

type Budget = { maxPriceGbp?: number; exactPrice?: boolean };
type OfferQuery = Location & Budget & { drink?: string; serving?: "any" | "pint"; limit: number };

function withinBudget(price: number, { maxPriceGbp, exactPrice }: Budget) {
  return maxPriceGbp === undefined || (exactPrice ? price === maxPriceGbp : price <= maxPriceGbp);
}

const pintPrice = matches("", "pint");

function hotTea(price: Price) {
  return genuineTeaListing({ category: price.category, drinkLabel: price.drink, servingSize: price.measure }) !== null;
}

// Any non-alcoholic drink named tea, hot or iced. The category keeps tea cocktails out.
function namedTea(price: Price, name = "tea") {
  return ["other", "soft-drink"].includes(price.category) && (" " + key(price.drink)).endsWith(" " + name);
}

function teaPrice(price: Price, query: string) {
  const name = query.replace(/teas$/, "tea");
  return name === "tea" ? hotTea(price) : namedTea(price, name);
}

function drinkGroup(price: Price) {
  if (hotTea(price)) return "tea";
  if (["soft-drink", "other", "coffee"].includes(price.category) && /^hot chocolate$/i.test(price.drink)) return "hot chocolate";
  if (["beer", "other"].includes(price.category) && isCiderLabel(price.drink)) return "cider";
  return price.category;
}

function nonAlcoholic(price: Price) {
  return ["coffee", "tea", "hot chocolate", "soft-drink"].includes(drinkGroup(price)) || namedTea(price);
}

// Only beer can use a dispense method such as "draught" in place of a size.
function isPintServingField(measure: Price["measure"], group?: string) {
  if (group === "beer") return isPintOrDispenseField(measure);
  return !!measure && /^(?:pint|568\s*ml)$/i.test(measure.trim());
}

function groupedRequest(query: string) {
  if (/^(?:any|all|anything|(?:(?:any|all|a) )?(?:drinks?|beverages?))$/.test(query)) return () => true;
  if (/^(?:tea (?:or|and) coffee|coffee (?:or|and) tea|hot drinks?)$/.test(query)) {
    return (price: Price) => {
      const group = drinkGroup(price);
      return !/\b(?:iced|cold)\b/i.test(price.drink) &&
        (group === "coffee" || group === "tea" || (query.startsWith("hot ") && group === "hot chocolate"));
    };
  }
  if (/^(?:(?:non alcoholic|zero proof|zero alcohol)(?: drinks?)?|alcohol free drinks?)$/.test(query)) {
    return (price: Price) => nonAlcoholic(price) || explicitlyZero(price);
  }
}

const wineByTheGlass = /^glass(?:es)? of wine$/;

function drinkKey(drink: string) {
  const raw = drink.trim().normalize("NFKC").replace(/^an?\s+/i, "").replace(/^1[⁄/]2\s*(?=pints?\b)/i, "half ");
  const query = key(raw).replace(/^(?:the )?cheap(?:est)? /, "").replace(/\b0 0$/, "0.0");
  if (!query.endsWith("s")) return query;
  const stem = query.slice(0, -1);
  const last = drinkKeywordSpans(stem).find(span => span.end === stem.length);
  return last?.category === "coffee" || last?.category === "soft-drink" ? stem : query;
}

const measuredDrink = /^(half(?: a)? pints?|(\d{1,4}) ?ml) (?:of )?(.+)$/;

function drinkRequest({ drink, serving }: Pick<OfferQuery, "drink" | "serving">) {
  const query = drinkKey(drink ?? "");
  if (drink && !query) throw new NightArchitectError("Give a drink name or category.");
  if (!drink || /^pints?$/.test(query) || (/^beers?$/.test(query) && serving !== "any")) {
    return { kind: "pints", match: pintPrice };
  }
  const group = groupedRequest(query);
  if (group) return { kind: "groups", match: (p: Price) =>
    !!p.observedAt && (serving !== "pint" || isPintServingField(p.measure, drinkGroup(p))) && group(p) };
  if (wineByTheGlass.test(query)) {
    return { kind: "menu", match: (p: Price) => serving !== "pint" && p.category === "wine"
      && measureFromServingSize(p.measure)?.endsWith("ml") === true };
  }
  const cup = /^cups? of (.+)$/.exec(query)?.[1];
  if (cup || /^(?:pot of tea|tea pot)$/.test(query)) {
    const measure = cup ? "cup" : "pot";
    const item = matches(cup ?? "tea", "any");
    return { kind: "menu", match: (p: Price) =>
      serving !== "pint" && p.measure?.toLowerCase() === measure && item(p) };
  }
  const measured = measuredDrink.exec(query);
  if (measured) {
    const ml = measured[2];
    const item = matches(measured[3]!, "any");
    return { kind: "menu", match: (p: Price) => {
      if (!p.measure || (serving === "pint" && !isPintServingField(p.measure))) return false;
      const size = ml ? p.measure.toLowerCase().replace(/\s/g, "") === ml + "ml"
        : measureFromServingSize(p.measure) === "half" || /^(?:½|1\/2) ?pint$/i.test(p.measure);
      return size && item(p);
    } };
  }
  const pint = /^(?:full )?pints? of (.+)$/.exec(query);
  const item = (pint?.[1] ?? query).replace(/^(coffee|tea|juice) drinks?$/, "$1");
  return { kind: "menu", namedPint: !!pint, match: matches(item, pint ? "pint" : serving) };
}

async function cityPints(city: CityConfig, input: OfferQuery) {
  const { limit } = input;
  const ranked = await loadRecentCityPintsOrNull(city.id);
  if (!ranked) throw new Error("City pint ranking unavailable");
  const rows = ranked.filter(row => withinBudget(row.priceGbp, input));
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
        ...rankedPint(row),
      });
      if (pubs.length === limit) break;
    }
  }
  return pubs;
}

export async function offers(input: OfferQuery) {
  const { kind, match, namedPint } = drinkRequest(input);
  const origin = await locatePriceSearch(input);
  const city = kind === "pints" || origin.city?.id === "london" ? origin.city : undefined;
  const now = Date.now();
  const scope = city ? { kind: "city", city: city.displayName,
    basis: kind === "pints" ? "City map pint ranking" : "Public pub menus in London boroughs" }
    : origin.borough ? { kind: "borough", borough: origin.borough } : {
      kind: "radius", radiusKm: origin.radiusKm,
      ...(origin.postcodeDistrict && {
        approximate: true, postcodeDistrict: origin.postcodeDistrict,
        basis: "The exact postcode was unavailable. Distances use the centre of listed venues in the postcode district.",
      }),
    };
  const includeNational = kind !== "pints" && input.serving !== "pint" && !namedPint;
  const ranked: Offer[] = city && kind === "pints"
    ? await cityPints(city, input)
    : await pricedOffers(city || origin.borough ? await londonMenus(origin, includeNational) : await nearbyFrom(origin),
      match, input, kind === "groups");
  const pubs = [];
  for (const pub of ranked) {
    const priceObservedAt = pintObservationTime(pub.observedAt, now);
    pubs.push({ ...pub, listingId: listingId(pub.id, pub, kind === "pints" ? city?.id : undefined),
      confidenceState: priceConfidence({ priceObservedAt }, now).state });
    if (pubs.length === input.limit) break;
  }
  return {
    url: site + cityMapShareUrl(origin.city?.id),
    ...(city?.id === "london" && kind !== "menu" && { guideUrl: site + "/borough" }),
    scope: {
      ...scope, windowMonths: CHEAPEST_PINT_WINDOW_MONTHS,
      ...(includeNational && (city || origin.borough) && {
        additionalCoverage: "London comparisons also check national pub listings for coffee, tea, hot chocolate and soft drinks.",
      }),
    },
    pubs,
    ...(kind === "groups" && pubs.length > 0 && {
      groupCount: ranked.length,
      message: "Lowest listed price per drink group. Serving sizes can differ or be unknown.",
    }),
    ...(!pubs.length && { message: city && kind === "pints" ? "No matching pints in the recent city ranking." : "No matching recent listings here." }),
  };
}

type Offer = Price & MapEvidence & ReturnType<typeof identity> & { distanceMetres: number };

export async function pricedOffers(candidates: Awaited<ReturnType<typeof nearbyFrom>>, match = pintPrice, budget: Budget = {}, byGroup = false) {
  const recent = recentCheapestPintPrice(londonDayKey(Date.now()));
  const menus = await Promise.all(candidates.map(({ pub }) => pricesFor(pub)));
  const best = new Map<string, Offer>();
  for (const [index, candidate] of candidates.entries()) {
    const { pub, distanceMetres } = candidate;
    for (const price of menus[index]!) {
      if (budget.maxPriceGbp !== undefined && price.priceGbp > budget.maxPriceGbp) break;
      if (!withinBudget(price.priceGbp, budget)) continue;
      if ("supplementalMenu" in candidate && candidate.supplementalMenu &&
          (price.category === "alcohol-free" || !nonAlcoholic(price))) continue;
      if (!recent(price.observedAt) || !match(price)) continue;
      const group = byGroup ? drinkGroup(price) : pub.id;
      const current = best.get(group);
      if (!current || price.priceGbp < current.priceGbp ||
        (price.priceGbp === current.priceGbp && distanceMetres < current.distanceMetres)) {
        best.set(group, { ...identity(pub), distanceMetres, ...price });
      }
      if (!byGroup) break;
    }
  }
  return [...best.values()].sort((a,b) => a.priceGbp - b.priceGbp || a.distanceMetres - b.distanceMetres);
}

function knownDrink(drink: string) {
  const query = drinkKey(drink);
  const item = measuredDrink.exec(query)?.[3] ?? query.replace(/^(?:cups?|pot|(?:full )?pints?) of /, "");
  return Boolean(groupedRequest(item)) || wineByTheGlass.test(item) || teaName.test(item) || /^(?:hot chocolate|water)$/.test(item)
    || /^(?:single|double) espresso$/.test(item)
    || drinkKeywordSpans(item).some(span => span.start === 0 && span.end === item.length);
}

export function drinkConstraint(subject: string, query: string) {
  // Admission and amenities can have prices too. A question about them still gets the branch link.
  if (/^(?:(?:beer|pub) gardens?|entry|entrance|admission|parking|tickets?|cover charges?|entry fees?|door charges?)$/i.test(subject)) return false;
  // Keep the price intent even when normalisation removes it from a rare drink name.
  return /\b(?:prices?|costs?|cheap(?:er|est)?|how much)\b|£/i.test(query)
    || knownDrink(subject) || /\b(?:pints?|cups?|pots?|\d+\s*ml)\b/i.test(subject)
    || drinkKeywordSpans(subject).length > 0;
}

export function drinkSubject(subject: string) {
  return subject.trim().replace(/^(?:what|how much) does (.+) cost$/i, "$1")
    .replace(/^(?:the )?(?:prices?|cost) (?:of|for) /i, "")
    .replace(/^(?:a|an|the) /i, "")
    .replace(/ prices?$/i, "");
}

function priceSearchParts(subject: string, hasBudget: boolean) {
  const [, cheap, rest] = /^(?:(?:the|an?) )?(cheap(?:est|er)? )?(.+)$/i.exec(subject) ?? [];
  if (!rest) return null;
  const separated = /^(.+?) (?:in|near|around|by) (.+)$/i.exec(rest);
  if (separated) return { cheap, itemName: separated[1]!, location: separated[2]! };
  // A pub name can start with a drink. Only split a short query with a price
  // cue, and match the longest drink first so "flat white" stays together.
  for (let end = rest.lastIndexOf(" "); end > 0; end = rest.lastIndexOf(" ", end - 1)) {
    const itemName = rest.slice(0, end);
    if (!cheap && !hasBudget && !/ prices?$/i.test(itemName)) continue;
    if (knownDrink(drinkSubject(itemName))) {
      return { cheap, itemName, location: rest.slice(end + 1) };
    }
  }
  return null;
}

function pubDrinkQuestion(query: string) {
  const start = /^(?:which|do any|are there any) (?:pubs?|bars?) (?:(?:nearby|(?:near|around) me) )?/i.exec(query);
  if (!start) return query;
  const offer = /^(?:((?:in|near|around|by) .+?) )?(?:lists?|sells?|serves?|offers?|has|have|with) (.+)$/i;
  const match = offer.exec(query.slice(start[0].length));
  if (!match) return query;
  const [, place, drink] = match;
  return place ? `${drink} ${place}` : drink!;
}

export function drinkSearchTerms(query: string) {
  const request = pubDrinkQuestion(query.trim().replace(/\s+/g, " ").replace(/[?!.]+$/, ""))
    .replace(/^where (in|near|around|by) (.+?) can (?:i|we) (?:get|find|buy|have) (.+)$/i, "$3 $1 $2")
    .replace(/^(?:where can (?:i|we) (?:get|find)|(?:show|find)(?: me)?) /i, "")
    .replace(/^(?:(?:what|where|which)(?: is| are|['’]s)|how much (?:is|are|for)) /i, "");
  const budget = / (?:(for|costs?|are|is) )?(?:(under|below|less than|up to) )?£\s*(\d{1,5}(?:\.\d{1,2})?)( or less)?(?= |$)/i;
  const [, verb, bound, amount, inclusive] = budget.exec(request) ?? [];
  if (!amount || !(verb || bound || inclusive)) return { comparison: request };
  const comparison = request.replace(budget, "").replace(/^which /i, "");
  const strict = bound && bound.toLowerCase() !== "up to";
  const maxPriceGbp = (Math.round(Number(amount) * 100) - (strict ? 1 : 0)) / 100;
  return { comparison, maxPriceGbp, exactPrice: !bound && !inclusive };
}

export function namedMenuPrices(menu: Price[], request: Budget & { drink: string }) {
  const { kind, match } = drinkRequest(request);
  const recent = recentCheapestPintPrice(londonDayKey(Date.now()));
  const matches = menu.filter(price => match(price) && (request.maxPriceGbp === undefined ||
    (withinBudget(price.priceGbp, request) && recent(price.observedAt))));
  if (kind !== "groups") return matches;

  // The menu is sorted by price. Keep each group's cheapest match before limiting the answer.
  const groups = new Map<string, Price>();
  for (const price of matches) {
    const group = drinkGroup(price);
    if (!groups.has(group)) groups.set(group, price);
  }
  return [...groups.values()];
}

export function searchOffers(query: string, limit: number) {
  const { comparison, maxPriceGbp, exactPrice } = drinkSearchTerms(query);
  // A cheap pub request uses the same menu comparison as cheap drinks, across drink groups.
  const subject = comparison
    .replace(/ (?:(?:near|around) me|nearby) ?, ?(?=\p{L})/iu, " in ")
    .replace(/ (?:at|in) (?:a )?pubs? (?=(?:in|near|around|by) )/i, " ")
    .replace(/^(?:pubs?|drinks?) prices? (?:(?:in|near|around|by) )?/i, "drinks in ")
    .replace(/^((?:the )?cheap(?:est|er)? )pubs? (?!with )(?:(?:in|near|around|by) )?/i, "$1drinks in ");
  const parts = priceSearchParts(subject, maxPriceGbp !== undefined);
  if (!parts) return null;
  const { cheap, itemName, location } = parts;
  if (!itemName || !location || /\b(?:pubs?|bars?|crawl|walk|at)\b/i.test(itemName)) return null;
  const noAlcohol = / without alcohol$/i;
  const nonAlcoholic = (noAlcohol.test(itemName) || noAlcohol.test(location))
    && /^(?:drinks?|beverages?)$/i.test(itemName.replace(noAlcohol, ""));
  const drink = nonAlcoholic ? "non-alcoholic drinks" : drinkSubject(itemName);
  const place = nonAlcoholic ? location.replace(noAlcohol, "") : location;
  if (!cheap && maxPriceGbp === undefined && !knownDrink(drink)) return null;
  return offers({ place, drink, maxPriceGbp, exactPrice, limit });
}

export function byName<T extends Pick<Venue, "name">>(name: string, pubs: T[]) {
  const clean = (s: string) => key(s).replace(/^the /, "");
  return pubs.filter(p => clean(p.name) === clean(name));
}
