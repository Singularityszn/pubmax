// In a Plan description, "near The Wine Bar" and "no wine" name no order.
// Keep "for my friend and me" together so a shared order counts as the
// requester's own. It takes priority over a companion's separate order.
// A null category alone cannot distinguish an unspecified drink from tea.
// Tea needs zeroProof to prevent the planner from pricing it as beer.

import { drinkCategoriesInText, drinkKeywordSpans } from "@/lib/drinkCategoryFromText";
import { normalizeDrinkHaystack } from "@/lib/drinkBrands";
import { drinkBrandAtStart } from "@/lib/drinkSubtypes";
import { NA_BRANDS } from "@/lib/nonAlcoholicDrinks";
import { PLAN_PRICE_AMOUNT } from "@/lib/planPriceLimits";
import type { DrinkCategory } from "@/lib/drinks";

const COMPANION = "(?:mates?|friends?|partners?|girlfriends?|boyfriends?|wife|wives|husbands?|dates?|mums?|dads?|brothers?|sisters?)";
const POSSESSIVE = "(?:my|our|her|his|their)";
const JOIN = String.raw`(?:\b(?:and|plus)\b|&)`;
const ITEM_BREAK = new RegExp(String.raw`${JOIN}|\bor\b`);
const ORDER_FOR_COMPANION = new RegExp(String.raw`\bfor ${POSSESSIVE} ${COMPANION}\b`);
const SOBRIETY = /\b(?:sober|not drinking|(?:isn|aren)'?t drinking)\b/;
const COMPANION_ORDER = new RegExp(
  String.raw`\b(?:${POSSESSIVE} ${COMPANION}|she|he)(?:'s|'d|'ll(?: be)?| is| are| would| will(?: be)?)? (?:wants?|likes?|loves?|drinks?|prefers?|fancy|fancies|drinking|having|have|has|${SOBRIETY.source})\b`,
);

const FIRST_PERSON_ON = /\b(i am|i'm|im|we are|we're|will be|[a-z]+'ll be|is|are|[a-z]+'s)\s+on\b/gi;
const FIRST_PERSON_CONSUMPTION = /\b(?:i am|i'm|im|we are|we're|i'll be|we'll be|i will be|we will be) (?:drinking|having)\b|\b(?:i|we) (?:want|fancy|drink|like|prefer|need)\b|\b(?:i'd|we'd|i would|we would) (?:like|love|prefer)\b|\b(?:i|we)(?:'ll| will) have\b|\bcan (?:i|we) get\b/;
const ORDER_FOR_SELF = /\bfor (?:me|myself|us)\b/;
const BEFORE_ORDER = new RegExp(String.raw`(?:${FIRST_PERSON_CONSUMPTION.source}|\b(?:drink|want|drinking|having|on))\s+(?:an?\s+)?$`);
const AFTER_ORDER = new RegExp(`^${ORDER_FOR_SELF.source}`);
const PERSONAL_ORDER = new RegExp(`${FIRST_PERSON_CONSUMPTION.source}|${ORDER_FOR_SELF.source}`);
const SUBJECT = `(?:${FIRST_PERSON_CONSUMPTION.source}|${COMPANION_ORDER.source})`;
const ORDER_SUBJECT = new RegExp(`^${SUBJECT}`);
const CLAUSE_BREAK = new RegExp(
  String.raw`\b(?:while|whilst|but|whereas|although|though|because|since|so|as(?=\s+${SUBJECT}))\b|[,;!?]|\.(?!\d)`,
);

const SPIRIT_WITH_MIXER = /\b(?:vodka|gin|rum|whisk(?:e)?y|tequila)\s*(?:&|\band\b|\bwith\b)\s*(?:(?:diet |regular )?(?:coke|cola)|ginger[ -](?:beer|ale)|lemonade|soda|tonic(?: water)?|(?:orange|cranberry|apple|pineapple)(?: juice)?)s?\b/g;

function mixerSpans(text: string) {
  return Array.from(text.matchAll(SPIRIT_WITH_MIXER), match => ({ start: match.index, end: match.index + match[0].length }));
}

const ENDS_SOBER = new RegExp(String.raw`${SOBRIETY.source}\s*$`);
const ANOTHER_ITEM = new RegExp(String.raw`${JOIN}\s*(?:an?|just|only)\b`);

function mixedSoftDrinks(categories: ReadonlySet<DrinkCategory>) {
  return categories.size === 2 && categories.has("coffee") && categories.has("soft-drink");
}

function startsPersonalOrder(left: string, right: string, next: string) {
  if (ORDER_FOR_SELF.test(next)) return true;
  const recipient = ORDER_FOR_SELF.exec(right);
  if (!recipient) return false;
  const order = right.slice(0, recipient.index);
  if (/\bfor\b/.test(order)) return false;
  // "Sober and wants a coffee" continues the companion's order. "Sober
  // and a coffee and lemonade for me" starts a separate personal order.
  if (ENDS_SOBER.test(left)) {
    return /^(?:an?|one|two|three|four|\d+)\b/.test(order) || drinkKeywordSpans(order)[0]?.start === 0;
  }
  // Never carry a companion's earlier beer into "and tea for me".
  return /^an? /.test(order) && !ANOTHER_ITEM.test(order) && mixedSoftDrinks(drinkCategoriesInText(order));
}

const CORDIAL_FRUIT = "(?:apple|blackcurrant|elderflower|lime|orange)";
const MIXER_PREFIX = new RegExp(
  String.raw`\b${CORDIAL_FRUIT}(?:\s+cordial)?(?:\s+and\s+|\s*&\s*)(?=(?:soda|lemonade|${CORDIAL_FRUIT}\s+(?:squash|cordial))\b)`,
  "g",
);

function splitOrders(text: string): string[] {
  // A mixer belongs to one order, even if a companion's order follows it.
  const clause = text.replace(MIXER_PREFIX, "");
  const orders: string[] = [];
  let start = 0;
  const matches = [...clause.matchAll(new RegExp(JOIN, "g"))];
  if (!matches.length) return [clause];
  const drinks = [...drinkKeywordSpans(clause), ...mixerSpans(clause)];
  const joins = matches.filter(join => !drinks.some(drink => drink.start < join.index && join.index < drink.end));
  for (const [i, join] of joins.entries()) {
    const left = clause.slice(start, join.index);
    const right = clause.slice(join.index + join[0].length).trimStart();
    const next = clause.slice(join.index + join[0].length, joins[i + 1]?.index);
    if (ORDER_FOR_SELF.test(left) || ORDER_FOR_COMPANION.test(left) || ORDER_SUBJECT.test(right)
      || (COMPANION_ORDER.test(left) && startsPersonalOrder(left, right, next))
      || (FIRST_PERSON_CONSUMPTION.test(left) && ORDER_FOR_COMPANION.test(next))) {
      orders.push(left);
      start = join.index + join[0].length;
    }
  }
  orders.push(clause.slice(start));
  return orders;
}

// "In Soho serving wine", "a night in Soho drinking cocktails": the drink a
// place serves or a crew drinks there is a request, never part of the place.
const SERVING = "serving|serves|serve|selling|sells|stocking|stocks|pouring|pours|doing|does|drinking|drinks|having|has|have|that|which|where|who";
const LOCATION_WORDS = "near|at|in|by|opposite|beside|next to|around|off|outside|behind|past|from|towards?|via";
// A bare "I" can end a list of recipients. "I'll have tea" starts a different order.
const SHARED_ORDER = new RegExp(
  String.raw`\bfor\s+(?:${POSSESSIVE}\s+${COMPANION}\s*${JOIN}\s*)+(?:me|myself|us|i(?=\s*(?:$|\b(?:${LOCATION_WORDS}|tonight|today|tomorrow)\b)))\b`,
  "g",
);
const REFUSAL = /\b(?:no|not|don't|dont|never|without|avoid|avoiding|except|hate|skip|instead of|rather than)\b/g;
const PINT_CONTENTS = new RegExp(String.raw`\bpint of (.+?)(?= (?:(?:and|or|with|plus|then|for)\b|&|${REFUSAL.source})|$)`, "g");
const SPAN_BREAK = `${LOCATION_WORDS}|${SERVING}|under|over|below|max|for|with`;
const ALCOHOL_FREE = /\b(?:sober|zero[ -]?(?:proof|alcohol)|non[ -]?alcoholic|alcohol[ -]?free|soft[ -]?drinks?)\b/;
const DECLINES_ALCOHOL = /\b(?:(?:no|avoid|avoiding)[ -]|(?:i|we) (?:don'?t|do not|never) (?:want(?: to (?:drink|have))?|drink|have) (?:any |an? )?)(?:alcohol(?![ -]free\b)|alcoholic drinks?)\b/g;
const STRENGTH = /(?<![a-z0-9£.,])(?:0%|zero\b(?![ -](?:proof|alcohol)\b)|af\b)/g;
const SPAN_END = `(?=\\b(?:${SPAN_BREAK})\\b|${FIRST_PERSON_CONSUMPTION.source}|${REFUSAL.source}|${ALCOHOL_FREE.source}|${STRENGTH.source}|$)`;
// "near The Wine Bar", "on Rye Lane", "at Gin and Juice": a place, never an order.
const LOCATION_SPAN = new RegExp(`\\b(?:${LOCATION_WORDS})\\b[^]*?${SPAN_END}`, "g");
const PLACE_NOUNS = "lane|street|st|road|rd|avenue|ave|way|alley|bowl|palace|crown|arms|inn|tavern|house|hall|yard|market|square|place|court|row|hill|rooms|tree|terrace|garden|gardens|menu|menus|list|lists";
// A place or menu named without a preposition: "Rye Lane", "Rose and Crown", "cocktail menu".
const PLACE_OR_MENU = new RegExp(`\\b[\\w'&-]+(?:\\s+(?:and|&)\\s+[\\w'&-]+)?\\s+(?:${PLACE_NOUNS})\\b`, "g");
// "on the Wine Bar terrace", "on Cocktail Alley": `on` names a place only
// when a place noun ends that one phrase. "Soho on the wine", "on the
// Prosecco" and "on a wine crawl" name no place, and "on wine then Borough
// Market" moves on to a place, so the drink before it stays a request.
const ON_PLACE_BREAK = `${SPAN_BREAK}|then|till|until|round|down|up|along|all|to`;
const ON_PLACE = new RegExp(`\\bon\\s+(?:(?!(?:${ON_PLACE_BREAK})\\b)[\\w'&-]+\\s+)*?(?:${PLACE_NOUNS})\\b`, "g");
const DRINK_MODIFIER = /(?:iced?|hot|cold|tap|bottled|craft)/;
const BETWEEN_DRINK_WORDS = new RegExp(String.raw`^(?:\s+${DRINK_MODIFIER.source})*\s*$`);
const REFUSAL_LEAD = new RegExp(String.raw`^\s*(?:(?:want(?: to (?:drink|have))?|like|drink|fancy|need|do|a|an|any|the|more|(?:glass|cup|pot|bottle|jug) of|${DRINK_MODIFIER.source}|(?:orange|apple|cranberry|pineapple)(?= juice\b))\s+)*`);
const COORDINATOR = /^\s+(?:or|nor)\s+/;
// Bare words the taxonomy reads as drinks that a night-out sentence rarely
// means as one: "a long session", "a bitter wind", and "shot" as an idiom.
const AMBIGUOUS_BARE_WORD = /\b(?:ryes?|roses?|ports?|punch(?:es)?|sours?|bitters?|sessions?|pales?|drafts?)(?![\wé])|\b(?:worth a|give (?:it|this|that) a|long|big) shot\b|\bshot at\b/g;

const PLACE_OR_VERB = new RegExp(`^(?:${PLACE_NOUNS}|${SERVING})$`);
const WATER_ORDER = new RegExp(
  String.raw`(?:\b(?:pint|glass|bottle|jug|cup|pot) of|(?:${FIRST_PERSON_CONSUMPTION.source})(?: a)?) water\b`,
  "g",
);
const UNPRICED_DRINK = new RegExp(
  String.raw`\b(?:tea|chai|hot chocolate|hot drinks?|milk|milkshake|mocktail|cold brew|${CORDIAL_FRUIT} cordial|(?:tap|drinking|bottled|cold|iced?|(?:just|only|drink|want|have|having)(?: a| some)?) water)\b|^\s*(?:(?:a|some) )?water\b`,
);
const REFUSED_DRINK = new RegExp(
  String.raw`${ALCOHOL_FREE.source}(?: (?:abv|alcohol)\b)?|${UNPRICED_DRINK.source}|\b(?:water|${CORDIAL_FRUIT} squash)\b`,
  "g",
);

function brandSpans(text: string) {
  const spans: { start: number; end: number; category: DrinkCategory }[] = [];
  for (const word of text.matchAll(/\S+/g)) {
    const start = word.index;
    if (start < (spans.at(-1)?.end ?? 0)) continue;
    const rest = text.slice(start);
    const brand = drinkBrandAtStart(rest);
    if (!brand) continue;
    for (const part of rest.matchAll(/\S+/g)) {
      const end = start + part.index + part[0].length;
      if (normalizeDrinkHaystack(text.slice(start, end)).length >= brand.name.length) {
        spans.push({ start, end, category: brand.category });
        break;
      }
    }
  }
  return spans;
}

const MENU_NAME = new RegExp(String.raw`\b(?:${NA_BRANDS.join("|")}|bitburger (?:zero|af|0%)|virgin bloody mary(?: af)?)(?!\w)`, "g");
const ORDER_TOKEN = new RegExp(String.raw`(${MENU_NAME.source})|\S+`, "g");

function singularOrders(text: string): string {
  const brands = brandSpans(text);
  return text.replace(ORDER_TOKEN, (word, menuName: string | undefined, start: number) => {
    if (menuName || word.length <= 3 || !word.endsWith("s") || word.endsWith("ss") || PLACE_OR_VERB.test(word) || word === "plus"
      || brands.some(brand => brand.start <= start && start < brand.end)) return word;
    if (word === "glasses") return "glass";
    if (word.length > 4 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
    return word.slice(0, -1);
  });
}

function orderDrinkSpans(text: string) {
  // A keyword can end inside the brand, as in "Pilsner Urquell 0.0".
  return [...drinkKeywordSpans(text), ...brandSpans(text)];
}

/**
 * Cut every refused drink out of a request. A refusal takes the whole drink it
 * names, as the shared taxonomy reads it ("no ginger beer", "no gin and
 * tonic"), then each drink coordinated with `or`/`nor`, including a colour
 * shared with the next drink ("no red or white wine"). A refused word that is
 * not a drink ("no frills or fuss wine night") refuses nothing after it.
 */
function withoutRefusals(text: string): string {
  const refusals = [...text.matchAll(REFUSAL)];
  if (!refusals.length) return text;
  const phrases: { start: number; end: number }[] = [];
  const spans = [...orderDrinkSpans(text), ...mixerSpans(text)];
  for (const match of text.matchAll(REFUSED_DRINK)) {
    spans.push({ start: match.index, end: match.index + match[0].length });
  }
  for (const span of spans.sort((a, b) => a.start - b.start)) {
    const last = phrases.at(-1);
    if (last && BETWEEN_DRINK_WORDS.test(text.slice(last.end, span.start))) last.end = Math.max(last.end, span.end);
    else phrases.push({ start: span.start, end: span.end });
  }
  const phraseAt = (at: number) => {
    const headAt = at + (REFUSAL_LEAD.exec(text.slice(at))?.[0].length ?? 0);
    // "Glass of white" belongs to the taxonomy. "Glass of wine" matches at "wine".
    const phrase = phrases.find(drink => drink.start >= at && drink.start <= headAt);
    return { headAt, phrase };
  };
  const coordinatedPhrase = (at: number) => {
    const coordinator = COORDINATOR.exec(text.slice(at));
    return coordinator ? phraseAt(at + coordinator[0].length).phrase : undefined;
  };
  let request = text;
  for (const marker of refusals) {
    const { headAt, phrase } = phraseAt(marker.index + marker[0].length);
    let end = phrase?.end;
    if (end === undefined) {
      const word = /^[\w'&-]+/.exec(text.slice(headAt))?.[0] ?? "";
      const next = coordinatedPhrase(headAt + word.length);
      const nextText = next ? text.slice(next.start, next.end) : "";
      const shared = `${word} ${nextText.split(" ").at(-1)}`;
      end = next && word && drinkKeywordSpans(shared).some((span) => span.start === 0 && span.end === shared.length)
        ? next.end
        : headAt + word.length;
    }
    for (let next = coordinatedPhrase(end); next; next = coordinatedPhrase(end)) end = next.end;
    request = request.slice(0, marker.index) + " ".repeat(end - marker.index) + request.slice(end);
  }
  return request;
}

// Resolve strength while a drink and its qualifier are still neighbours.
// A location can otherwise hide the brand or move a number next to another drink.
function markStrengths(text: string): string {
  if (!text.match(STRENGTH)) return text;
  const drinks = orderDrinkSpans(text);
  return text.replace(STRENGTH, (strength, start: number) => {
    const end = start + strength.length;
    const after = text.slice(end).trimStart();
    const before = text.slice(0, start);
    if (/^(?:abv|alcohol|drinks?|only)\b/.test(after)
      || (strength !== "zero" && (BEFORE_ORDER.test(before) || AFTER_ORDER.test(after)))) return "alcohol-free";
    const nextToDrink = drinks.some(drink => {
      if (drink.category === "alcohol-free" && drink.start <= start && drink.end >= end) return true;
      if (strength === "zero" && drink.category !== "beer") return false;
      if (drink.start >= end && !text.slice(end, drink.start).trim()) return true;
      if (drink.end > start) return false;
      const gap = text.slice(drink.end, start).trim();
      return !gap || (strength !== "af" && gap === "at");
    });
    return nextToDrink ? "alcohol-free" : strength;
  });
}

function orderWords(clause: string): string {
  const normalized = clause
    .replace(new RegExp(PLAN_PRICE_AMOUNT, "gi"), " ")
    .replace(/\b(?:zero|0)[ -]per ?cent\b/g, "0%")
    .replace(/(?<![a-z0-9£.,])(?:zero\b|0(?:\.0+)?\s*%|0\.0+)\s*(?=(?:miles?|metres?|km|walking|chance|discounts?|off)\b)/g, " ")
    .replace(/(?<![a-z0-9£.,])0\.0+\s*%/g, "alcohol-free")
    .replace(/(?<![a-z0-9£.,])(?:0\s*%|0\.0+(?![a-z0-9.,]))/g, "0%")
    .replace(/\bwithout[ -]alcohol(?![ -]free\b)\b/g, "alcohol-free")
    .replace(DECLINES_ALCOHOL, "sober")
    .replace(/\bnot drinking\b/g, "sober")
    .replace(/\s+/g, " ");
  const request = markStrengths(singularOrders(normalized))
    .replace(LOCATION_SPAN, " ")
    .replace(ON_PLACE, " ")
    .replace(PLACE_OR_MENU, " ")
    .replace(MENU_NAME, "alcohol-free")
    .replace(WATER_ORDER, "drinking water")
    .replace(/\bginger[ -]ale\b/g, "ginger beer")
    .replace(/\b(?:long island|bloomsbury) iced? tea\b/g, "cocktail");
  // Keep the beer signal in "pint of bitter" even when "bitter" alone is ambiguous.
  const measured = request.replace(PINT_CONTENTS, (_, contents: string) => {
    const categories = drinkCategoriesInText(contents);
    const otherDrink = !categories.has("beer") && (categories.size > 0 || UNPRICED_DRINK.test(contents));
    return otherDrink ? contents : `pint ${contents}`;
  });
  return withoutRefusals(measured).replace(AMBIGUOUS_BARE_WORD, " ");
}

function drinkChoices() {
  return { categories: new Set<DrinkCategory>(), unpriced: false };
}

function readOrders(clauses: string[]) {
  const consumed = drinkChoices();
  const requested = drinkChoices();
  let noAlcohol = false;
  for (const ownClause of clauses) {
    const target = PERSONAL_ORDER.test(ownClause) ? consumed : requested;
    const order = orderWords(ownClause);
    const categories = drinkCategoriesInText(order);
    for (const brand of brandSpans(order)) categories.add(brand.category);
    noAlcohol ||= categories.has("alcohol-free") || ALCOHOL_FREE.test(order);
    // A strength qualifier must not compete with a named drink such as lemonade.
    for (const category of categories) if (category !== "alcohol-free") target.categories.add(category);
    // Tea and hot chocolate have no price category of their own. Never cost them as pints.
    target.unpriced ||= order.split(ITEM_BREAK).some(item =>
      UNPRICED_DRINK.test(item) && !(item === order ? categories : drinkCategoriesInText(item)).size);
  }
  return { noAlcohol, consumed, requested };
}

export function planDrinkRequest(query: string): { category: DrinkCategory | null; zeroProof: boolean } {
  const clauses = query
    .replace(/[‘’]/g, "'")
    .replace(/[‐‑]/g, "-")
    .replace(/(\d),(?=\d)/g, "$1.")
    .toLocaleLowerCase()
    .replace(FIRST_PERSON_ON, "$1 drinking")
    .split(CLAUSE_BREAK)
    .flatMap(clause => splitOrders(clause.replace(SHARED_ORDER, "for me")));
  const personal = clauses.filter(clause => !ORDER_FOR_COMPANION.test(clause) && !COMPANION_ORDER.test(clause));
  const own = readOrders(personal);
  const hasOwnOrder = personal.some(clause => PERSONAL_ORDER.test(clause))
    || own.noAlcohol || [own.consumed, own.requested].some(choice => choice.unpriced || choice.categories.size);
  // "A sober walk for my mates" is the whole request when there is no separate order.
  const { noAlcohol, consumed, requested } =
    !hasOwnOrder && personal.length !== clauses.length ? readOrders(clauses) : own;
  const { categories, unpriced } = consumed.categories.size || consumed.unpriced ? consumed : requested;
  const mixed = categories.size > 1 || (unpriced && categories.size > 0);
  return {
    category: mixed ? "other" : categories.size === 1 ? [...categories][0] ?? null : null,
    zeroProof: noAlcohol || mixedSoftDrinks(categories) || (unpriced && !categories.size),
  };
}
