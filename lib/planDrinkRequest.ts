// In a Plan description, "near The Wine Bar" and "no wine" name no order.
// Keep "for my friend and me" together so a shared order counts as the
// requester's own. It takes priority over a companion's separate order.
// A null category alone cannot distinguish an unspecified drink from tea.
// Tea needs zeroProof to prevent the planner from pricing it as beer.

import { CITIES } from "@/lib/cities";
import { COFFEE_KEYWORDS, drinkCategoriesInText, drinkKeywordSpans } from "@/lib/drinkCategoryFromText";
import { normalizeDrinkHaystack } from "@/lib/drinkBrands";
import { drinkBrandAtStart } from "@/lib/drinkSubtypes";
import { NA_BRANDS, ZERO_LABEL_BRAND } from "@/lib/nonAlcoholicDrinks";
import { NIGHT_AREAS } from "@/lib/nightAreas";
import { requestedServing, type PlanServing } from "@/lib/planDrinkServing";
import { PLAN_FOOD_ITEM, PLAN_PRICE_AMOUNT } from "@/lib/planPriceLimits";
import type { DrinkCategory } from "@/lib/drinks";

const COMPANION = "(?:mates?|friends?|partners?|girlfriends?|boyfriends?|wife|wives|husbands?|dates?|mums?|dads?|brothers?|sisters?)";
const POSSESSIVE = "(?:my|our|her|his|their)";
const RECIPIENT = `(?:${POSSESSIVE} ${COMPANION}|him|her|them|himself|herself|themselves)`;
const JOIN = String.raw`(?:\b(?:and|plus)\b|&)`;
const ORDER_JOIN = String.raw`${JOIN}|\bthen\b`;
const ITEM_BREAK = new RegExp(String.raw`${ORDER_JOIN}|\bor\b`);
const ORDER_FOR_COMPANION = new RegExp(String.raw`\bfor ${RECIPIENT}\b`);
const SOBRIETY = /\bsober\b/;
const COMPANION_SUBJECT = `(?:${POSSESSIVE} ${COMPANION}|she|he|they)`;
const SHARED_SUBJECT = new RegExp(
  String.raw`(?<!\bfor\s)\b(?:${COMPANION_SUBJECT}\s*${JOIN}\s*(?:i|me)|(?:i|me)\s*${JOIN}\s*${COMPANION_SUBJECT})\b`, "g",
);
const NEITHER_OF_US = new RegExp(
  String.raw`\bneither (?:${RECIPIENT} nor (?:i|me)|(?:i|me) nor ${RECIPIENT})\b`, "g",
);
const COMPANION_ORDER = new RegExp(
  String.raw`^\s*${COMPANION_SUBJECT}\b|` +
  String.raw`\b${COMPANION_SUBJECT}(?:'s|'re|'d|'ll(?: be)?| is| are| would| will(?: be)?)? (?:also )?(?:wants?|likes?|loves?|drinks?|prefers?|fancy|fancies|drinking|having|have|has|sticks? to|sticking to|in the mood for|${SOBRIETY.source})\b`,
);

const FIRST_PERSON_ON = /\b(i am|i'm|im|we are|we're|they're|will be|[a-z]+'ll be|is|are|[a-z]+'s)\s+on\b/gi;
const FIRST_PERSON_CONSUMPTION = /\b(?:i am|i'm|im|we are|we're|i'll be|we'll be|i will be|we will be) (?:drinking|having|sticking to)\b|\b(?:i|we) (?:want|fancy|drink|like|prefer|need|stick to)\b|\b(?:i'd|we'd|i would|we would) (?:like|love|prefer)\b|\b(?:i|we)(?:'ll| will) have\b|\bcan (?:i|we) get\b/;
const ORDER_FOR_SELF = /\bfor (?:me|myself|us)\b/;
const BEFORE_ORDER = new RegExp(String.raw`(?:${FIRST_PERSON_CONSUMPTION.source}|\b(?:drink|want|drinking|having|on))\s+(?:an?\s+)?$`);
const AFTER_ORDER = new RegExp(`^${ORDER_FOR_SELF.source}`);
const PERSONAL_ORDER = new RegExp(`${FIRST_PERSON_CONSUMPTION.source}|${ORDER_FOR_SELF.source}`);
const SUBJECT = `(?:${FIRST_PERSON_CONSUMPTION.source}|${COMPANION_ORDER.source})`;
const ORDER_SUBJECT = new RegExp(`^${SUBJECT}`);
const NEXT_SPEAKER = String.raw`(?:\b(?:i|we|${COMPANION_SUBJECT})\b|${SUBJECT})`;
const NEW_RECIPIENT = String.raw`[^,;!?.]*?\bfor (?:me|myself|us|${RECIPIENT})\b`;
const CLAUSE_WORDS = "while|whilst|but|whereas|although|though";
const CONNECTOR = "because|since|so|as";
const CLAUSE_BREAK = new RegExp(
  String.raw`\b(?:${CLAUSE_WORDS}|because of|(?:${CONNECTOR})(?=\s+(?:${NEXT_SPEAKER}|${NEW_RECIPIENT})))\b|[;!?]|\.(?!\d)`,
);

const CORDIAL_FLAVOUR = /(?:lime|orange|blackcurrant|elderflower|apple)/;
const CORDIAL_MIXER = new RegExp(
  String.raw`\b${CORDIAL_FLAVOUR.source}(?: cordials?)?\s*(?:and|&)\s*(?=(?:soda|lemonade|${CORDIAL_FLAVOUR.source} (?:squash|cordials?))\b)`,
  "g",
);
const MIXER_JOIN = /\s*(?:&|\band\b|\bwith\b)\s*/;
const SPIRIT_MIXER = /(?:(?:diet |regular )?(?:coke|cola|pepsi)(?: zero| max)?|ginger[ -](?:beer|ale)|lemonade|soda|tonic(?: water)?|(?:orange|cranberry|apple|pineapple)(?: juice)?)s?/;
const MIXED_DRINK = new RegExp(
  String.raw`\b(?:(?:vodka|gin|rum|whisk(?:e)?y|tequila)${MIXER_JOIN.source}${SPIRIT_MIXER.source}|(?:lager|beer|cider)${MIXER_JOIN.source}(?:lime|blackcurrant|lemonade))\b`,
  "g",
);

function mixerSpans(text: string) {
  return Array.from(text.matchAll(MIXED_DRINK), match => ({ start: match.index, end: match.index + match[0].length }));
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

function splitOrders(text: string): string[] {
  // A mixer belongs to one order, even if a companion's order follows it.
  const clause = text.replace(CORDIAL_MIXER, "");
  const orders: string[] = [];
  let start = 0;
  const matches = [...clause.matchAll(new RegExp(ORDER_JOIN, "g"))];
  if (!matches.length) return [clause];
  const drinks = [...drinkKeywordSpans(clause), ...mixerSpans(clause)];
  const joins = matches.filter(join => !drinks.some(drink => drink.start < join.index && join.index < drink.end));
  for (const [i, join] of joins.entries()) {
    const left = clause.slice(start, join.index);
    const right = clause.slice(join.index + join[0].length).trimStart();
    const next = clause.slice(join.index + join[0].length, joins[i + 1]?.index);
    if ((ORDER_FOR_COMPANION.test(next) && (join[0] === "then" || AT_PLACE.test(left)))
      || ORDER_FOR_SELF.test(left) || ORDER_FOR_COMPANION.test(left) || ORDER_SUBJECT.test(right)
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
const SERVING = "offer|offers|offering|serving|serves|serve|selling|sells|stocking|stocks|pouring|pours|doing|does|drinking|drinks|having|has|have|that|which|where|who";
const LOCATION_WORDS = "near|at|in|by|opposite|beside|next to|around|off|outside|behind|past|from|towards?|via";
const AT_PLACE = new RegExp(String.raw`\b(?:${LOCATION_WORDS})\s+`);
const NEGATED_DRINK = /\b(?:(?:neither|none) of us (?:drinks?|wants?(?: to (?:drink|have))?|will drink|(?:is|are|will be) (?:drinking|having))|(?:do(?:es)?(?:n'?t| not)|won'?t|will not|never) drink|(?:(?:isn|aren)'?t|not|won'?t be|will not be) (?:drinking|having))\b/g;
const END_OF_ORDER = new RegExp(
  String.raw`^\s*(?:$|[,;!?.&]|(?:${LOCATION_WORDS}|${CLAUSE_WORDS}|${CONNECTOR}|tonight|today|tomorrow|this evening|anymore|and|then|with|for)\b)`,
);

// “Neither of us drinks” declines alcohol. “Neither of us drinks wine” declines only wine.
function declinedDrink(phrase: string, start: number, sentence: string): string {
  const rest = sentence.slice(start + phrase.length);
  const adjective = /^\s+(?:any )?alcoholic(?: drinks?)?\b/.exec(rest);
  if (adjective) return END_OF_ORDER.test(rest.slice(adjective[0].length)) ? "sober" : "no";
  return END_OF_ORDER.test(rest) || /^\s+(?:(?:any )?(?:alcohol(?![ -]free\b)|booze)|anything alcoholic)\b/.test(rest)
    ? "sober" : "no";
}

// A bare "I" can end a list of recipients. "I'll have tea" starts a different order.
const SHARED_ORDER = new RegExp(
  String.raw`\bfor\s+(?:${RECIPIENT}\s*${JOIN}\s*)+(?:me|myself|us|i(?=\s*(?:$|\b(?:${LOCATION_WORDS}|tonight|today|tomorrow)\b)))\b`,
  "g",
);
export const PLAN_DRINK_REFUSAL = /\b(?:no|not|don't|dont|never|without|avoid|avoiding|except|hate|skip|instead of|rather than)\b/g;
const PINT_CONTENTS = /\bpint of (.+?)(?= (?:(?:and|or|with|plus|then|for)\b|&)|$)/g;
const SPAN_BREAK = `${LOCATION_WORDS}|${SERVING}|then|under|over|below|max|for|with`;
const ALCOHOL_FREE = /\b(?:sober|zero[ -]?(?:proof|alcohol)|non[ -]?alcoholic|alcohol[ -]?free|soft[ -]?drinks?)\b/;
const DECLINES_ALCOHOL = /\b(?:(?:no|avoid|avoiding)[ -]|(?:do(?:es)?(?:n'?t| not)|never) (?:want(?: to (?:drink|have))?|drink|have) (?:any |an? )?)(?:alcohol(?![ -]free\b)|alcoholic drinks?|anything alcoholic|booze)\b/g;
const STRENGTH = /(?<![a-z0-9£.,])(?:0%|zero\b(?![ -](?:proof|alcohol)\b)|af\b)/g;
const CONTAINER = "glass|bottle|jug|pitcher|cup|pot|can";
const SERVING_UNIT = `pint|${CONTAINER}`;
const SPAN_END = `(?=\\b(?:${SPAN_BREAK})\\b|${FIRST_PERSON_CONSUMPTION.source}|${PLAN_DRINK_REFUSAL.source}|${ALCOHOL_FREE.source}|${STRENGTH.source}|$)`;
// "near The Wine Bar", "on Rye Lane", "at Gin and Juice": a place, never an order.
const LOCATION_SPAN = new RegExp(`\\b(?:${LOCATION_WORDS})\\b[^]*?${SPAN_END}`, "g");
const PLACE_NOUNS = "lane|street|st|road|rd|avenue|ave|way|alley|bowl|palace|crown|arms|inn|tavern|house|hall|yard|market|square|place|court|row|hill|rooms|tree|terrace|garden|gardens|menu|menus|list|lists";
const PLACE_END = new RegExp(`\\s+(?:station|${PLACE_NOUNS})$`);
const NAMED_PLACE = new RegExp(
  String.raw`^(?:the\s+[\w'-]+\s+(?!and\b|or\b)[\w'-]+|(?:an?|the)\s+(?:[\w'&-]+\s+){1,4}(?:bar|pub|${PLACE_NOUNS}))\b`,
);
const BARE_CONTAINER = new RegExp(String.raw`^(?:${CONTAINER})\s*(?:${ITEM_BREAK.source}|$)`);
const BY_SERVING = new RegExp(String.raw`^by the (${SERVING_UNIT})(?:\s+(?:please|only|each|tonight|today|tomorrow|this evening))*\s*$`);
const NEXT_SERVING = new RegExp(String.raw`^(?:an?|another|some|one|two|three|four|\d+|${SERVING_UNIT})\b`);

// "In Camden and tea" starts another item for the same person.
// "At Gin and Juice" and "near Camden or The Lucky Saint" name places.
function stripLocation(span: string) {
  // "By the bottle" names a serving. "By the Bottle and Glass" names a place.
  const unit = BY_SERVING.exec(span)?.[1];
  if (unit) return unit === "can" ? " canned " : ` ${unit} `;
  for (const join of span.matchAll(new RegExp(ITEM_BREAK, "g"))) {
    const next = span.slice(join.index + join[0].length).trimStart();
    if (NAMED_PLACE.test(next)) continue;
    const place = span.slice(0, join.index).replace(AT_PLACE, "").trim();
    // A bare container can finish a venue name ("Cock and Bottle"). An
    // article or contents still start a new order ("and a bottle of beer").
    const newItem = NEXT_SERVING.test(next) && (!BARE_CONTAINER.test(next) || /\b(?:pub|bar|venue|stop)$/.test(place));
    if (newItem || join[0] === "or" || join[0] === "plus"
      || AREA_NAMES.has(place) || AREA_NAMES.has(place.replace(PLACE_END, ""))) {
      return ` ${span.slice(join.index)}`;
    }
  }
  return " ";
}

// A place or menu named without a preposition: "Rye Lane", "Rose and Crown", "cocktail menu".
const PLACE_OR_MENU = new RegExp(`\\b[\\w'&-]+(?:\\s+(?:and|&)\\s+[\\w'&-]+)?\\s+(?:${PLACE_NOUNS})\\b`, "g");
// "on the Wine Bar terrace", "on Cocktail Alley": `on` names a place only
// when a place noun ends that one phrase. "Soho on the wine", "on the
// Prosecco" and "on a wine crawl" name no place, and "on wine then Borough
// Market" moves on to a place, so the drink before it stays a request.
const ON_PLACE_BREAK = `${SPAN_BREAK}|then|till|until|round|down|up|along|all|to`;
const ON_PLACE = new RegExp(`\\bon\\s+(?:(?!(?:${ON_PLACE_BREAK})\\b)[\\w'&-]+\\s+)*?(?:${PLACE_NOUNS})\\b`, "g");
const DRINK_MODIFIER = /(?:iced?|hot|cold|tap|bottled|craft|alcoholic)/;
const BETWEEN_DRINK_WORDS = new RegExp(String.raw`^(?:\s+${DRINK_MODIFIER.source})*\s*$`);
const REFUSAL_LEAD = new RegExp(String.raw`^\s*(?:(?:want(?: to (?:drink|have))?|like|drink|fancy|need|do|a|an|any|the|more|half|(?:${SERVING_UNIT}) of|${DRINK_MODIFIER.source}|(?:orange|apple|cranberry|pineapple)(?= juice\b))\s+)*`);
const COORDINATOR = /^\s+(?:or|nor)\s+/;
// Bare words the taxonomy reads as drinks that a night-out sentence rarely
// means as one: "a long session", "a bitter wind", and "shot" as an idiom.
const AMBIGUOUS_BARE_WORD = /\b(?:ryes?|roses?|ports?|punch(?:es)?|sours?|bitters?|sessions?|pales?|drafts?)(?![\wé])|\b(?:worth a|give (?:it|this|that) a|long|big) shot\b|\bshot at\b/g;

const PLACE_OR_VERB = new RegExp(`^(?:${PLACE_NOUNS}|${SERVING})$`);
const WATER_ORDER = new RegExp(
  String.raw`(?:(?<=\b(?:${SERVING_UNIT}) of)|\bstick(?:s|ing)? to|(?:${FIRST_PERSON_CONSUMPTION.source})(?: a)?) water\b`,
  "g",
);
const UNPRICED_DRINK = new RegExp(
  String.raw`\b(?:tea|chai|hot chocolate|hot drinks?|milk|milkshake|mocktail|cold brew|${CORDIAL_FLAVOUR.source} cordial|(?:tap|drinking|bottled|cold|iced?|(?:just|only|drink|want|have|having)(?: a| some)?) water)\b|^\s*(?:(?:a|some) )?water\b`,
);
export const MILK_DRINK = new RegExp(
  String.raw`\b(?:tea|${COFFEE_KEYWORDS.join("|")}|cold\s+brew|chai|(?:hot\s+)?chocolate)\b`,
);
const MILK = String.raw`(?:(?:oat|almond|coconut|soy|soya|dairy)\s+)?milk\b`;
const REFUSED_DRINK = new RegExp(
  String.raw`${MILK_DRINK.source}\s+(?:with|and)\s+${MILK}|${ALCOHOL_FREE.source}(?: (?:abv|alcohol)\b)?|${UNPRICED_DRINK.source}|\b(?:water|${CORDIAL_FLAVOUR.source} squash)\b`,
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

const ZERO_LABEL = new RegExp(String.raw`\b${ZERO_LABEL_BRAND.source}\s*0\b(?![.,]\d|\s*(?:%|miles?|metres?|km|walking|chance|discounts?|off)\b)`, "g");
const MENU_NAME = new RegExp(String.raw`\b(?:${NA_BRANDS.join("|")}|bitburger (?:zero|af|0%)|virgin bloody mary(?: af)?)(?!\w)`, "g");
const ORDER_TOKEN = new RegExp(String.raw`(${MENU_NAME.source})|\S+`, "g");

function singularWord(word: string): string {
  if (word.length <= 3 || !word.endsWith("s") || word.endsWith("ss") || PLACE_OR_VERB.test(word) || word === "plus") return word;
  if (word === "glasses") return "glass";
  if (word === "halves") return "half";
  if (word.length > 4 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  return word.slice(0, -1);
}

const AREA_NAMES = new Set([
  ...NIGHT_AREAS.flatMap(({ name, aliases }) => [name, ...aliases]),
  ...Object.values(CITIES).map(city => city.displayName),
].map(name => name.toLocaleLowerCase().split(/\s+/).map(singularWord).join(" ")));

function singularOrders(text: string): string {
  const brands = brandSpans(text);
  return text.replace(ORDER_TOKEN, (word, menuName: string | undefined, start: number) => {
    if (menuName || brands.some(brand => brand.start <= start && start < brand.end)) return word;
    return singularWord(word);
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
  const refusals = [...text.matchAll(PLAN_DRINK_REFUSAL)];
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
    const phrase = phrases.find(drink => drink.start >= at && drink.start <= headAt && !text.startsWith("pint of ", drink.start));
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

const HALF_PORTION = new RegExp(String.raw`\bhalf (?:of )?(?:an? )?(?:${PLAN_FOOD_ITEM}|hour|mile)\b`, "g");

function servingForOrder(order: string): PlanServing | null {
  if (!/\bhalf\b/.test(order)) return requestedServing(order);
  // "Half lager" names a measure. "Half Moon" does not.
  const drink = order.replace(HALF_PORTION, " ");
  if (orderDrinkSpans(drink).some(({ start }) => /\bhalf[ -]$/.test(drink.slice(0, start)))) return "half";
  return requestedServing(drink);
}

function orderWords(clause: string) {
  const normalized = clause
    .replace(new RegExp(PLAN_PRICE_AMOUNT, "gi"), " ")
    .replace(/\b(?:zero|0)[ -]per ?cent\b/g, "0%")
    .replace(/(?<![a-z0-9£.,])(?:zero\b|0(?:\.0+)?\s*%|0\.0+)\s*(?=(?:miles?|metres?|km|walking|chance|discounts?|off)\b)/g, " ")
    .replace(/(?<![a-z0-9£.,])0\.0+\s*%/g, "alcohol-free")
    .replace(/(?<![a-z0-9£.,])(?:0\s*%|0\.0+(?![a-z0-9.,]))/g, "0%")
    .replace(/\bhalf-pint/g, "half pint")
    .replace(/\bwithout[ -]alcohol(?![ -]free\b)\b/g, "alcohol-free")
    .replace(/\s+/g, " ");
  const request = markStrengths(singularOrders(normalized))
    .replace(LOCATION_SPAN, stripLocation)
    .replace(ON_PLACE, " ")
    .replace(PLACE_OR_MENU, " ")
    .replace(ZERO_LABEL, "alcohol-free")
    .replace(MENU_NAME, "alcohol-free")
    .replace(WATER_ORDER, " drinking water")
    .replace(/\bginger[ -]ale\b/g, "ginger beer")
    .replace(/\b(?:long island|bloomsbury) iced? tea\b/g, "cocktail");
  const accepted = withoutRefusals(request);
  // Keep the beer signal in "pint of bitter" even when "bitter" alone is ambiguous.
  const measured = accepted.replace(PINT_CONTENTS, (_, contents: string) => {
    const categories = drinkCategoriesInText(contents);
    const otherDrink = !categories.has("beer") && (categories.size > 0 || UNPRICED_DRINK.test(contents));
    return otherDrink ? contents : `pint ${contents}`;
  });
  const order = measured.replace(AMBIGUOUS_BARE_WORD, (word, at: number) =>
    /\b(?:half(?: of)?(?: a)?|pitcher of)[ -]$/.test(measured.slice(0, at)) ? word : " ");
  return { order, serving: servingForOrder(accepted) };
}

function drinkChoices() {
  return { categories: new Set<DrinkCategory>(), unpriced: false, serving: null as PlanServing | null };
}

function orderList(sentence: string) {
  let personal = false;
  return sentence.split(",").flatMap(item =>
    splitOrders(item.replace(SHARED_ORDER, "for me")).map(text => {
      const companion = ORDER_FOR_COMPANION.test(text) || COMPANION_ORDER.test(text);
      // A list can continue the same request without repeating “I want”.
      personal = !companion && (personal || PERSONAL_ORDER.test(text));
      return { text, personal, companion };
    }),
  );
}

function readOrders(clauses: ReturnType<typeof orderList>) {
  const consumed = drinkChoices();
  const requested = drinkChoices();
  let noAlcohol = false;
  for (const { text, personal } of clauses) {
    const target = personal ? consumed : requested;
    const { order, serving } = orderWords(text);
    const categories = drinkCategoriesInText(order);
    for (const brand of brandSpans(order)) categories.add(brand.category);
    if (serving && (categories.size || UNPRICED_DRINK.test(order))) {
      target.serving = target.serving && target.serving !== serving ? "other" : serving;
    }
    noAlcohol ||= categories.has("alcohol-free") || ALCOHOL_FREE.test(order);
    // A strength qualifier must not compete with a named drink such as lemonade.
    for (const category of categories) if (category !== "alcohol-free") target.categories.add(category);
    // Tea and hot chocolate have no price category of their own. Never cost them as pints.
    target.unpriced ||= order.split(ITEM_BREAK).some(item => {
      const unpriced = UNPRICED_DRINK.test(item);
      if (!unpriced && !ALCOHOL_FREE.test(item)) return false;
      const drinks = item === order ? categories : drinkCategoriesInText(item);
      return drinks.size === 0 ? unpriced : drinks.size === 1 && drinks.has("alcohol-free");
    });
  }
  return { noAlcohol, consumed, requested };
}

export function planDrinkRequest(query: string): { category: DrinkCategory | null; zeroProof: boolean; serving: PlanServing | null } {
  const clauses = query
    .replace(/[‘’]/g, "'")
    .replace(/["“”]/g, "")
    .replace(/[‐‑]/g, "-")
    .replace(/(\d),(?=\d)/g, "$1.")
    .toLocaleLowerCase()
    .replace(/\bteetotal(?:l?er)?\b/g, "sober")
    .replace(/\b(stick(?:s|ing)?) with\b/g, "$1 to")
    .replace(NEITHER_OF_US, "neither of us")
    .replace(SHARED_SUBJECT, "we")
    .replace(/\bfollowed by\b/g, "then")
    .replace(DECLINES_ALCOHOL, "sober")
    .replace(NEGATED_DRINK, declinedDrink)
    .replace(FIRST_PERSON_ON, "$1 drinking")
    .split(CLAUSE_BREAK)
    .flatMap(orderList);
  const personal = clauses.filter(clause => !clause.companion);
  const own = readOrders(personal);
  const hasOwnOrder = personal.some(clause => clause.personal)
    || own.noAlcohol || [own.consumed, own.requested].some(choice => choice.unpriced || choice.categories.size);
  // "A sober walk for my mates" is the whole request when there is no separate order.
  const { noAlcohol, consumed, requested } =
    !hasOwnOrder && personal.length !== clauses.length ? readOrders(clauses) : own;
  const { categories, unpriced, serving } = consumed.categories.size || consumed.unpriced ? consumed : requested;
  const mixed = categories.size > 1 || (unpriced && categories.size > 0);
  return {
    serving,
    category: mixed ? "other" : categories.size === 1 ? [...categories][0] ?? null : null,
    zeroProof: noAlcohol || mixedSoftDrinks(categories) || (unpriced && !categories.size),
  };
}
