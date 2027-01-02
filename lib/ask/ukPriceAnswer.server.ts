import "server-only";

// Pal's answer from the price search that covers every pub and drink we hold.
// The city pack behind the other tools holds one pint per pub in one city.

import { checkPlanActions } from "@/lib/ask/menuDiscovery.server";
import { extractArea, resolveAskPriceIntent } from "@/lib/ask/router";
import type { AskPriceEvidence, AskToolContext, AskToolResult } from "@/lib/ask/toolContract";
import { PRICE_SEARCH_CARD_KEY, type AskCard, type AskToolName } from "@/lib/ask/types";
import { beerPintServing } from "@/lib/beerPintServing";
import { publicPubsById, searchDrinkPrices, searchPublicPubs } from "@/lib/chatgpt/data.server";
import { byName } from "@/lib/chatgpt/drinks.server";
import { NightArchitectError } from "@/lib/chatgpt/error";
import { locate } from "@/lib/chatgpt/places.server";
import type { PublicPub } from "@/lib/chatgpt/server";
import { enabledCityContainingPoint } from "@/lib/cities";
import { searchComparisonPubs } from "@/lib/comparisonPubs.server";
import { DRINK_MEASURE_LABEL, measureFromServingSize } from "@/lib/drinkMeasure";
import { drinkCategoryFromText, drinkKeywordSpans } from "@/lib/drinkCategoryFromText";
import { isDrinkCategory } from "@/lib/drinks";
import { formatDrinkTagName } from "@/lib/drinkTagName";
import { formatGbp } from "@/lib/formatGbp";
import { haversineKm } from "@/lib/haversine";
import { getUkNationalPubRows } from "@/lib/ukNationalPubSearch.server";
import { loadVenueAliasResolver } from "@/lib/venueAliases";

const MAX_PICKS = 4;
const MAX_DRINKS = 6;
const NAMESAKE_READS = 10;
const NAMESAKES_SHOWN_FROM = 40;
/** Two records this close are one pub. */
const SAME_PUB_KM = 0.2;
/** Read past the picks, because a shared word can match another kind of drink ("rose" and rose lemonade). */
const OTHER_DRINK_READS = 24;
const SOFT_CATEGORIES: ReadonlySet<string> = new Set(["soft-drink", "coffee", "alcohol-free", "other"]);
const PRICE_TOOLS: ReadonlySet<string> = new Set(["search_venues", "cheapest_pint_near", "venue_prices", "venue_drinks"]);
/** These want a route or a kind of pub, and the pub search answers them. */
const PUB_REQUEST_RE = /\b(?:plan|crawl|route|stops?|night|cheap\w*\s+(?:\w+\s+)?(?:pubs?|bars?|places?|drinks?))\b/i;
/** Only plain words may join the drink to the pub: "gluten free", "vegan" and the rest need the menu search. */
const NAMED_DRINKS_RE = /^(?:what|which)\s+(drink|beer|wine|cocktail|pint)s?(?:\s+(?:do|does|can|could|are|is|there|they|you|we|i|have|has|got|get|buy|sell|serve|stock|offer|available))*\s+at\s+(.{2,80}?)[?.!]*$/i;

/** "Guinness at The Lamb", with no question around it. */
const DRINK_AT_RE = /^(?!.*\bcheap)([\p{L}\s'’&-]{2,40}?)\s+at\s+(.{2,80}?)[?.!]*$/iu;

const SHARED_NAME = "More than one pub is called";
const STREET_RE = /\b(?:street|road|lane|avenue|row|way|square|place|terrace)$/i;

const ALLERGY_RE = /\b(?:gluten|coeliacs?|celiacs?|allerg\w*|intoleran\w*|lactose|(?:dairy|nut|sulphite)[\s-]free|gf\s+(?:beer|lager|ale|cider|pint|drink)s?)\b/i;
const ALLERGY_WARNING = "I can't confirm allergies. Ask the bar before you order.";

const GENERIC_PLACE_RE = /^(?:home|work|(?:an?|any|some|my|your|the\s+(?:pub|bar))\b)/i;

type RecordedPrice = PublicPub["prices"][number];
type PricedPub = Pick<PublicPub, "id" | "name" | "area" | "latitude" | "longitude"> & { prices: RecordedPrice[] };

export function answersUkPrices(tool: string): tool is AskToolName {
  return PRICE_TOOLS.has(tool);
}

function result(tool: AskToolName, pubs: readonly PricedPub[], cards: AskCard[], priceEvidence: AskPriceEvidence[], answerHint: string): AskToolResult {
  return {
    ok: true, tool, cards, priceEvidence, answerHint,
    data: { venues: pubs.map(({ id, latitude: lat, longitude: lng }) => ({ id, lat, lng })) },
    provenance: cards.length ? [{ kind: "directory", label: "On record" }] : [],
    proposals: pubs.slice(0, 3).map(({ id, name }) => ({ id: `open:${id}`.slice(0, 80), kind: "open_venue", label: `Open ${name}`, venueId: id })),
  };
}

function serving(price: RecordedPrice): string | null {
  const measure = measureFromServingSize(price.measure);
  return measure ? DRINK_MEASURE_LABEL[measure] : price.measure && !/^not stated$/i.test(price.measure) ? price.measure : null;
}

/** Spoken words name every serving that is not a pint, so a half never sounds like one. */
function spoken(price: RecordedPrice): string {
  const size = measureFromServingSize(price.measure) === "pint" ? null : serving(price)?.toLowerCase();
  return `${formatDrinkTagName(price.drink)}${size ? ` (${size})` : ""}`;
}

function priceCard(pub: PricedPub, price: RecordedPrice, index: number, title: string): { card: AskCard; evidence: AskPriceEvidence } {
  const key = `${PRICE_SEARCH_CARD_KEY}${pub.id}:${index}`;
  const category = isDrinkCategory(price.category) ? price.category : drinkCategoryFromText(price.drink) ?? "beer";
  return {
    card: {
      key, venueId: pub.id, title, place: pub.area, price: price.priceGbp,
      note: [formatDrinkTagName(price.drink), serving(price)].filter(Boolean).join(" · "),
      provenance: { kind: category === "beer" ? "directory" : "published-menu", label: "On record" },
    },
    evidence: {
      kind: "listed-drink", cardKey: key, venueId: pub.id, priceGbp: price.priceGbp, category,
      drink: price.drink, source: "directory", reportedAt: null, serving: price.measure ?? null,
    },
  };
}

/** "Cheapest Guinness in Soho", in any town. Null when the ask is not one drink's price in one place. */
export async function ukAreaPriceAnswer(tool: AskToolName, ctx: AskToolContext): Promise<AskToolResult | null> {
  if (ctx.nearReader || PUB_REQUEST_RE.test(ctx.query)) return null;
  const intent = resolveAskPriceIntent(ctx.query);
  const category = drinkCategoryFromText(ctx.query);
  const otherDrink = intent.kind === "unsupported" && intent.coverage.code !== "UNSUPPORTED_FOOD_PRICE_COMPARISON"
    && category !== null;
  const query = ctx.query.trim().replace(/[,\s]+please[?.!]*$/i, "")
    .replace(/\brose(?=\s+(?:wine\b|in\b|near\b|around\b))/i, "rosé").replace(/\bhalf(?:\s+a)?\s+of\b/i, "half pint of");
  // "Cheapest cider" means a pint of it. A half is an answer only where no pint is listed.
  const asPint = /\b(?:halves|half|pints?|bottles?|cans?)\b/i.test(query) ? query : query.replace(/\bciders?\b/i, "pint of cider");
  const limit = (otherDrink ? OTHER_DRINK_READS : MAX_PICKS) + (ctx.excludeVenueIds?.size ?? 0);
  if (!otherDrink && intent.kind !== "drink-venues" && !(intent.kind === "pint" && !intent.venueName && !intent.foodAvailability)) return null;
  let found: Awaited<ReturnType<typeof searchDrinkPrices>>;
  try {
    found = await searchDrinkPrices(asPint, limit);
    if (asPint !== query && !found?.length) found = await searchDrinkPrices(query, limit);
  } catch (error) {
    if (!(error instanceof NightArchitectError)) console.warn("ask.uk-prices.failed", { message: String(error) });
    return null;
  }
  const pubs = found?.flatMap(({ pub, area, prices: all }): PricedPub[] => {
    // "Rose" and "punch" also name soft drinks. A named cocktail is filed under its own kind, so it stays.
    const strong = otherDrink && !SOFT_CATEGORIES.has(category!) && !/\bciders?\b/i.test(query);
    const prices = strong ? all.filter((price) => !SOFT_CATEGORIES.has(price.category ?? "other")) : all;
    return ctx.excludeVenueIds?.has(pub.id) || !prices.length ? [] : [{
      id: pub.id, name: pub.name, latitude: pub.latitude, longitude: pub.longitude, area: area || pub.locality || pub.address, prices,
    }];
  }).slice(0, MAX_PICKS);
  if (!pubs) return null;
  if (!pubs.length) return otherDrink ? result(tool, [], [], [], "I couldn't find a price for that. Try one drink and one place, like cheapest wine in Soho.") : null;
  const rows = pubs.map((pub) => priceCard(pub, pub.prices[0]!, 0, pub.name));
  await checkPlanActions(rows.map((row) => row.card), ctx.cityId);
  const [first] = rows;
  return result(tool, pubs, rows.map((row) => row.card), rows.map((row) => row.evidence),
    `Cheapest: ${spoken(pubs[0]!.prices[0]!)} at ${first!.card.title}, ${formatGbp(first!.card.price!)}.`);
}

function firstDrink(text: string): string | null {
  const [span] = drinkKeywordSpans(text.toLowerCase());
  return span ? text.slice(span.start, span.end) : null;
}

function allergyMentioned(query: string, said: readonly SaidTurn[]): boolean {
  return ALLERGY_RE.test(query) || said.some((turn) => turn.role === "user" && ALLERGY_RE.test(turn.content));
}

/** Whatever tool found it, no price is given to someone with an allergy without this warning. An estimate is only in the words. */
export function withAllergyWarning(answer: string, cards: readonly AskCard[], query: string, said: readonly SaidTurn[]): string {
  const priced = /£\s?\d/.test(answer) || cards.some((card) => card.price !== null || /£\s?\d/.test(card.note ?? ""));
  return priced && allergyMentioned(query, said) && !answer.includes(ALLERGY_WARNING) ? `${ALLERGY_WARNING} ${answer}` : answer;
}

/** An allergy is never matched by a drink's kind. A named pub's menu search checks its own labels, so it keeps those asks. */
export function allergyAnswer(tool: AskToolName, query: string, said: readonly SaidTurn[]): AskToolResult | null {
  if (!allergyMentioned(query, said) || !(firstDrink(query) || /\b(?:pints?|drinks?)\b/i.test(query))) return null;
  const intent = resolveAskPriceIntent(query);
  if (("venueName" in intent && intent.venueName) || asksNamedPubDrinks(query)) return null;
  return result(tool, [], [], [], "I can't check allergies across pubs. Ask which beer is gluten free at one named pub and I'll check its menu labels. Always ask the bar before you order.");
}

/** True when a reply says nothing but a new drink, a new place or both. */
function saysOnly(text: string, ...parts: (string | null)[]): boolean {
  const rest = parts.reduce<string>((left, part) => part ? left.replace(part.toLowerCase(), " ") : left, text.toLowerCase());
  return !rest.replace(/\b(?:what|how|about|and|or|ok|in|near|around|for|the|an?|some|cheap(?:est)?|instead|please|then)\b|[^\p{L}\p{N}]/gu, "");
}

async function placeNamed(reply: string): Promise<string | null> {
  const place = reply.trim().replace(/^(?:(?:and|or|ok)\s+)?(?:(?:what|how)\s+about\s+)?/i, "").replace(/[,\s]*(?:please|then|instead)?[?.!]*$/i, "");
  return /^[\p{L}'’\s-]{3,40}$/u.test(place) && await isPlace(place) ? place : null;
}

/**
 * The latest ask, whole, in a talk about a drink's price in a place. "In
 * Camden" and "what about wine" swap that one part, and every other word stays,
 * so "gluten free" and "half" are never lost. Null when the reply is anything more.
 */
export async function wholePriceAsk(said: readonly string[]): Promise<string | null> {
  let whole = null as string | null;
  for (const text of said) {
    const drink = firstDrink(text);
    const area = extractArea(text);
    const last: string | null = whole;
    const lastArea = last && extractArea(last);
    const swaps = last && lastArea && (!drink && !area ? true : saysOnly(text, drink, area));
    const place = swaps ? area ?? (drink ? lastArea : await placeNamed(text)) : null;
    if (last && lastArea && place) {
      const lastDrink = firstDrink(last);
      const moved: string = last.replace(lastArea, () => place);
      whole = !drink ? moved : lastDrink ? moved.replace(new RegExp(`(?:pints? of )?${lastDrink}`, "i"), () => drink) : moved.replace(/\bpints?\b/i, () => drink);
    } else {
      whole = area && /\bcheap(?:est)?\b/i.test(text) ? text : null;
    }
  }
  return whole;
}

/** A whole menu gives the cheapest of each kind of drink, the pint first. Cordials would fill it otherwise. */
function cheapestFirst(prices: readonly RecordedPrice[], wholeMenu: boolean): RecordedPrice[] {
  const sorted = [...prices].sort((a, b) => a.priceGbp - b.priceGbp);
  if (!wholeMenu) {
    const pints = sorted.filter((price) => measureFromServingSize(price.measure) === "pint");
    return pints.length ? [...pints, ...sorted.filter((price) => !pints.includes(price))] : sorted;
  }
  const kinds = new Map<string, RecordedPrice>();
  for (const price of sorted) {
    const kind = price.category ?? "other";
    const pint = kind === "beer" && beerPintServing(kind, price.measure, price.drink);
    const current = kinds.get(kind);
    if (!current || (pint && !beerPintServing(kind, current.measure, current.drink))) kinds.set(kind, price);
  }
  return [...kinds].sort(([a], [b]) => Number(b === "beer") - Number(a === "beer")).map(([, price]) => price);
}

function drinkAtPub(query: string): { name: string; view: { drink: string } } | null {
  const [, drink, name] = DRINK_AT_RE.exec(query.trim()) ?? [];
  if (!drink || !name || GENERIC_PLACE_RE.test(name) || (!/\sin\s|,/i.test(name) && extractArea(name)) || resolveAskPriceIntent(query).kind !== "none") return null;
  // Only a drink may stand before "at", so "quiet pint at" and "meet for coffee at" are other asks.
  const label = drink.toLowerCase().replace(/^an?\s+/, "");
  return drinkKeywordSpans(label).some((span) => span.start === 0 && span.end === label.length) ? { name, view: { drink: label } } : null;
}

function namedPub(query: string): { name: string; view: Parameters<typeof publicPubsById>[2] } | null {
  const drinks = NAMED_DRINKS_RE.exec(query.trim());
  if (drinks) {
    const kind = drinks[1]!.toLowerCase();
    return { name: drinks[2]!, view: kind === "drink" ? "menu" : { drink: kind === "pint" ? "pint of beer" : kind } };
  }
  const drinkAt = drinkAtPub(query);
  if (drinkAt) return drinkAt;
  const intent = resolveAskPriceIntent(query);
  const name = "venueName" in intent ? intent.venueName : null;
  if (!name) return null;
  if (intent.kind !== "menu") return { name, view: intent.kind === "recorded-drinks" && intent.category ? { drink: intent.category } : "pints" };
  const drink = query.slice(0, query.search(/\bat\s+/i))
    .replace(/^.*?\b(?:how much(?:\s+(?:is|are|for|does))?|prices?(?:\s+(?:of|for))?|costs?(?:\s+(?:of|for))?)\s*/i, "")
    .replace(/^(?:a|an|the|some)\s+/i, "").replace(/\b(?:costs?|prices?)\b/gi, "").trim();
  // The pub's own menu search reads sizes and labels. This one only knows a drink's name.
  if (drink && !/^[\p{L}\s'’&-]+$/u.test(drink)) return null;
  return { name, view: drink ? { drink } : "menu" };
}

/** A reply is joined to the ask before it: "The George; The George in Croydon", or "The George; the one in Croydon". */
function withRepliedArea(name: string): string {
  const [first, ...replies] = name.split(/;\s*/);
  const reply = replies.at(-1);
  if (!reply) return name;
  const area = /^(?:the one\s+)?in\s+(.+)$/i.exec(reply)?.[1];
  return area ? `${first} in ${area}` : reply;
}

type PubView = Parameters<typeof publicPubsById>[2];

function apart(a: Pick<PublicPub, "latitude" | "longitude">, b: Pick<PublicPub, "latitude" | "longitude">): boolean {
  return haversineKm([a.longitude, a.latitude], [b.longitude, b.latitude]) > SAME_PUB_KM;
}

/** Every listed pub of this name, in one city or the whole UK. The pub search reads only the first few. */
function namesakesIn(name: string, cityId: string | null) {
  return byName(name, [...getUkNationalPubRows() ?? []])
    .filter((row) => cityId === null || enabledCityContainingPoint(row.lat, row.lng)?.id === cityId)
    .map(({ id, lat: latitude, lng: longitude }) => ({ id, latitude, longitude }));
}

async function pricedNamesakes(ids: readonly string[], view: PubView): Promise<PricedPub[]> {
  const { canonical } = await loadVenueAliasResolver();
  // Outside the boroughs, the town in the address says which pub it is.
  const towns = new Map((getUkNationalPubRows() ?? []).filter((row) => ids.includes(row.id)).map((row) => [row.id, row.address.split(",").at(-2)?.trim()]));
  const options: PricedPub[] = [];
  for (const pub of await publicPubsById([...new Set(ids.map(canonical))].slice(0, NAMESAKES_SHOWN_FROM), false, view)) {
    const prices = cheapestFirst(pub?.prices.filter((price) => price.status === "recorded") ?? [], view === "menu");
    if (pub && prices.length && options.every((other) => apart(other, pub))) {
      const town = towns.get(pub.id) ?? "";
      options.push({ ...pub, area: pub.area || (STREET_RE.test(town) ? "" : town), prices });
    }
  }
  return options.sort((a, b) => a.prices[0]!.priceGbp - b.prices[0]!.priceGbp);
}

async function onePubAnswer(tool: AskToolName, ctx: AskToolContext, pub: PricedPub, view: PubView): Promise<AskToolResult> {
  const picks = cheapestFirst(pub.prices, view === "menu").slice(0, MAX_DRINKS);
  const rows = picks.map((price, index) => priceCard(pub, price, index, pub.name));
  await checkPlanActions(rows.map((row) => row.card), ctx.cityId);
  const lead = picks.slice(0, 3).map((price) => `${spoken(price)} ${formatGbp(price.priceGbp)}`).join(", ");
  return result(tool, [pub], rows.map((row) => row.card), rows.map((row) => row.evidence), `${pub.name}: ${lead}.`);
}

/** A shared name is never enough to pick one pub, so show each one with its area and cheapest price. */
async function namesakesAnswer(tool: AskToolName, ctx: AskToolContext, name: string, options: readonly PricedPub[]): Promise<AskToolResult> {
  const pubs = options.slice(0, MAX_PICKS);
  const rows = pubs.map((pub) => priceCard(pub, pub.prices[0]!, 0, pub.name));
  await checkPlanActions(rows.map((row) => row.card), ctx.cityId);
  const each = pubs.map((pub) => `${pub.area ? `${pub.area}: ` : ""}${spoken(pub.prices[0]!)} ${formatGbp(pub.prices[0]!.priceGbp)}`).join(", ");
  return result(tool, pubs, rows.map((row) => row.card), rows.map((row) => row.evidence), `${SHARED_NAME} ${name}. ${each}.`);
}

type SaidTurn = { role: string; content: string };

/** "The one in Redbridge", after Pal listed the pubs of one name. */
export async function pickedNamesake(tool: AskToolName, ctx: AskToolContext, said: readonly SaidTurn[]): Promise<AskToolResult | null> {
  const list = said.findLast((turn) => turn.role === "assistant")?.content.split(`${SHARED_NAME} `)[1];
  const name = list && /^(.+?)(?:\. (?=[^.]*£)|, and none I know)/.exec(list)?.[1];
  if (!name) return null;
  const reply = ctx.query.split(/;\s*/).at(-1)!.replace(/[,\s]*(?:please)?[?.!]*$/i, "");
  // "A pint at The Crown in Redbridge" is a new ask, not a choice from this list.
  const area = (reply.toLowerCase().includes(name.toLowerCase()) ? /\bin\s+(.+)$/i : /^(?:(?:the\s+)?one\s+)?(?:in\s+)?(.+?)(?:\s+one)?$/i).exec(reply)?.[1]?.replace(/^the\s+/i, "");
  if (!area) return null;
  const ask = namedPub(ctx.query) ?? namedPub(said.findLast((turn) => turn.role === "user")?.content ?? "");
  const view = ask?.view ?? "pints";
  if (!list.includes("£")) {
    if (!await isPlace(area)) return null;
    const wanted = typeof view === "object" ? view.drink : `what ${view === "pints" ? "pints" : "drinks"} do they have`;
    return ukNamedPubPriceAnswer(tool, { ...ctx, query: `${wanted} at ${name} in ${area}` });
  }
  const chosen = (await pricedNamesakes(namesakesIn(name, ctx.cityId).map((row) => row.id), view)).filter((option) => option.area.toLowerCase() === area.toLowerCase());
  return !chosen.length ? null : chosen.length > 1 ? namesakesAnswer(tool, ctx, name, chosen) : onePubAnswer(tool, ctx, chosen[0]!, view);
}

/** "A pint at The George", in a city with fifteen of them. Null when the name is one pub. */
export async function sharedPubNameAnswer(tool: AskToolName, ctx: AskToolContext): Promise<AskToolResult | null> {
  try {
    const intent = resolveAskPriceIntent(ctx.query);
    const asked = intent.kind === "pint" && intent.venueName ? { name: intent.venueName, view: "pints" as const }
      : intent.kind === "menu" ? namedPub(ctx.query) : null;
    if (!asked || asked.view === "menu") return null;
    const named = namesakesIn(asked.name, ctx.cityId);
    if (!named.some((pub) => apart(pub, named[0]!))) return null;
    const options = await pricedNamesakes(named.map((pub) => pub.id), asked.view);
    // One priced pub is no choice, and it may not be the one people mean by the name.
    return options.length > 1 ? await namesakesAnswer(tool, ctx, asked.name, options) : null;
  } catch (error) {
    console.warn("ask.uk-prices.failed", { message: String(error) });
    return null;
  }
}

async function isPlace(name: string): Promise<boolean> {
  return locate({ place: name }, false).then(() => true, () => false);
}

/** One named pub anywhere in the UK, for when the city pack has no price for the ask. */
export async function ukNamedPubPriceAnswer(tool: AskToolName, ctx: AskToolContext): Promise<AskToolResult | null> {
  const asked = namedPub(ctx.query);
  if (!asked) return null;
  const named = { ...asked, name: withRepliedArea(asked.name) };
  try {
    // "Pints at Waterloo" means the area, though a pub has that name too.
    if (drinkAtPub(ctx.query) && await isPlace(named.name)) return null;
    const ids = byName(named.name, await searchComparisonPubs(named.name.replace(/^the /i, ""), NAMESAKE_READS)).map((pub) => pub.id);
    const branch = ids.length ? null : /^(.+?)(?:\s+in\s+|,\s*)\S/i.exec(named.name)?.[1];
    const branches = branch ? byName(branch, await searchPublicPubs(named.name, NAMESAKE_READS)) : [];
    const read = await publicPubsById(ids.length ? ids : branches.map((pub) => pub.id), false, named.view);
    const pubs = read.filter((pub): pub is PublicPub => pub !== null);
    const here = pubs.filter((pub) => enabledCityContainingPoint(pub.latitude, pub.longitude)?.id === ctx.cityId);
    // A shared name is never enough to pick one pub.
    // The other tools would answer these asks with pubs nobody named, so say what is missing.
    const say = (hint: string) => asksNamedPubDrinks(ctx.query) ? result(tool, [], [], [], hint) : null;
    const [pub, namesake] = here.length ? here : pubs;
    const prices = pub?.prices.filter((price) => price.status === "recorded") ?? [];
    if (!pub) return branch ? say(`I have no prices I can match to ${named.name}.`) : null;
    const local = branch ? here : [...here, ...namesakesIn(named.name, ctx.cityId)];
    const others = local.length ? local : pubs;
    if (!branch && !local.length && namesakesIn(named.name, null).some((other) => apart(other, pub))) {
      return result(tool, [], [], [], `${SHARED_NAME} ${named.name}, and none I know is in this city. Which town is yours in?`);
    }
    if (namesake || others.some((other) => apart(other, pub))) {
      if (!branch && !asksNamedPubDrinks(ctx.query)) return null;
      const options = await pricedNamesakes([...new Set(others.map((other) => other.id))], named.view);
      if (options.length > 1) return await namesakesAnswer(tool, ctx, named.name, options);
      if (options[0] && (branch || !others.some((other) => apart(other, options[0]!)))) return await onePubAnswer(tool, ctx, options[0], named.view);
      if (!options[0]) return say(`${SHARED_NAME} ${named.name}, and I have no price for them.`);
      const only = await onePubAnswer(tool, ctx, options[0], named.view);
      const where = options[0].area ? ` in ${options[0].area}` : "";
      return { ...only, answerHint: `I only have prices for one pub called ${named.name}${where}. ${only.answerHint}` };
    }
    if (!prices.length) return say(`I have no price for that at ${pub.name}.`);
    return await onePubAnswer(tool, ctx, { ...pub, prices }, named.view);
  } catch (error) {
    if (!(error instanceof NightArchitectError)) console.warn("ask.uk-prices.failed", { message: String(error) });
    return null;
  }
}

/** True when the city pack does not hold the pub, or holds it without the drink that was asked for. */
export function needsUkNamedPubPrice(query: string, results: readonly AskToolResult[]): boolean {
  if (results.some((row) => row.degraded || row.cards.some((card) => card.price !== null))) return false;
  const { kind } = resolveAskPriceIntent(query);
  return kind === "menu" || kind === "recorded-drinks" || !results.some((row) => row.ok);
}

/** The drinks question the city pack has no tool for: "what drinks do they have at The Lamb". */
export function asksNamedPubDrinks(query: string): boolean {
  return NAMED_DRINKS_RE.test(query.trim()) || drinkAtPub(query) !== null;
}
