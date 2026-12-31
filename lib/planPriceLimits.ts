import { BEERS, BEER_PLACE_ALIAS } from "@/lib/beers";
import { drinkSubtypeFromText } from "@/lib/drinkSubtypes";

export const PLAN_PRICE_AMOUNT = String.raw`(?:£\s*(\d+(?:[.,]\d{1,2})?)(?!\d|[.,]\d)|(\d+(?:[.,]\d{1,2})?)\s*(?:pounds?|quid)\b)`;
const LIMIT = String.raw`(?:under|below|up to|less than|max(?:imum)?)`;
const PLAN_DRINK_ITEM = String.raw`(?:pints?|drinks?|beers?)`;
const MEASURED_SERVING = String.raw`\d+(?:[.,]\d+)?\s*[a-z]+`;
const DRINK_CONTAINER = String.raw`(?:bottles?|cans?|glass(?:es)?|shots?|jugs?|litres?|packs?|pitchers?|steins?|six-packs?)`;
const SERVING_QUANTITY = String.raw`(?:an?|the|each|one|two|three|four|five|six|seven|eight|nine|ten|half|quarter|double|triple|several|few|dozen|\d+(?:/\d+)?)`;
const SERVING_PREFIX = String.raw`(?:(?:${MEASURED_SERVING}|bottled|canned|${SERVING_QUANTITY})[ -]+(?:of\s+)?|${SERVING_QUANTITY}\s*[x×]\s*)`;
const DRINK_NOUN = String.raw`(?:${PLAN_DRINK_ITEM}|${DRINK_CONTAINER}|cocktails?)`;
const PLAN_VENUE_AMENITY = String.raw`(?:\d+|one|two|three|four|five|six)\s+(?:pubs?|bars?|stops?)\s+(?:serving|serves|where|with)\b`;
const LOCATION_START = String.raw`(?:at|in|from|near|around|within|inside|outside|by|where)`;
const PLAN_PRICE_SUBJECT_BOUNDARY = String.raw`\b(?:with|per|each|afterwards|later|${LOCATION_START}|${PLAN_VENUE_AMENITY})\b`;
const FOOD_SERVING_MEASURE = String.raw`(?:(?:about|around|approximately|roughly|circa|almost|nearly|at least|at most|more than|less than|over|under|up to)\s+)?\d+(?:[.,]\d+)?\s*(?:mg|g|grams?|kg|kilograms?|ml|millilitres?|cl|centilitres?|l|litres?|oz|ounces?|lb|lbs)`;
const FOOD_SERVING_PREFIX = new RegExp(String.raw`(?:^|\b|${PLAN_PRICE_AMOUNT})\s*(?:for\s+)?(?:${SERVING_QUANTITY}|${FOOD_SERVING_MEASURE})[ -]+(?:(?!(?:${PLAN_PRICE_SUBJECT_BOUNDARY}|\b(?:${DRINK_NOUN}|pubs?|bars?|stops?|venues?)\b))(?:${FOOD_SERVING_MEASURE}|(?!${FOOD_SERVING_MEASURE}(?:[ -]|$))[a-z0-9]+(?:/\d+)?)[ -]+)*$`, "i");
const FOOD_SERVING_NOUN = String.raw`servings?(?:[ -]+(?!(?:${LOCATION_START}|per|each|afterwards|later|and|plus|priced|cost(?:s|ing)?|${LIMIT}|${DRINK_NOUN}|pubs?|bars?|stops?|venues?)\b|${PLAN_PRICE_AMOUNT})[a-z0-9]+(?:/\d+)?)*`;
export const PLAN_FOOD_ITEM = String.raw`(?:${FOOD_SERVING_NOUN}|meals?|slices?|portions?|lunch|dinner|breakfast|dish(?:es)?|food|eat|pizzas?|burgers?|kebabs?|chips|(?:Sunday\s+)?roasts?|steaks?|sandwich(?:es)?|salads?|curr(?:y|ies)|soups?|pastas?|tacos?|burritos?)`;
const CONTENTS_WORD = String.raw`(?!(?:and|plus|for|under|below|up|less|than|max(?:imum)?|priced|cost(?:s|ing)?)\b|${PLAN_PRICE_SUBJECT_BOUNDARY})[a-z]+`;
const DRINK_SUBJECT = String.raw`(?:${SERVING_PREFIX})*${DRINK_NOUN}(?:\s+of\s+(?:${MEASURED_SERVING}|${CONTENTS_WORD}|\d+(?:/\d+)?)(?:[ -]+(?:${MEASURED_SERVING}|${CONTENTS_WORD}|\d+(?:/\d+)?))*)?(?:\s+(?:${MEASURED_SERVING}|${DRINK_CONTAINER}))?`;
const VENUE_ITEM = String.raw`(?:${DRINK_SUBJECT}|${PLAN_FOOD_ITEM})`;
const VENUE_ITEM_JOIN = String.raw`(?:\b(?:and|plus)\b|[+&])`;
const PLAN_VENUE_ITEM_LIMIT_PREFIX = String.raw`\bserves\s+${VENUE_ITEM}\b(?:\s*${VENUE_ITEM_JOIN}\s*${VENUE_ITEM}\b)*\s*${VENUE_ITEM_JOIN}\s*${LIMIT}\s*`;
const BEER_STYLES = new Map(BEERS.map(({ id, label }) => [id, drinkSubtypeFromText(label, "beer")?.longLabel.toLowerCase()]));

// “Guinness stout” names one drink in both the pub requirements and the price limit.
export function planBeerPhrases(id: string, name: string): string[] {
  const style = BEER_STYLES.get(id);
  return style ? [`${name} ${style}`, `${style} ${name}`, name] : [name];
}

const BEER_NAME = "(?:" + BEERS.flatMap(({ id, label, aliases }) => [label, ...(aliases ?? [])]
  .filter((name) => name !== BEER_PLACE_ALIAS)
  .flatMap((name) => planBeerPhrases(id, name)))
  .sort((left, right) => right.length - left.length)
  .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replaceAll(" ", "\\s+").replaceAll("'", "['’]"))
  .join("|") + ")";
const PLAN_BEER = new RegExp(String.raw`\b${BEER_NAME}\b`, "gi");

/** "Camden Hells in Camden" names the area only once. */
export function withoutPlanBeerNames(text: string): string {
  return text.replace(PLAN_BEER, " ");
}

export function planBeerNamesChanged(before: string, after: string): boolean {
  const names = (text: string) => text.toLowerCase().match(PLAN_BEER)?.join("|");
  return names(before) !== names(after);
}

const PRICED_DRINK = String.raw`(?:${DRINK_SUBJECT}|(?:${SERVING_PREFIX})*${BEER_NAME})`;
const PLAN_DRINK_BEFORE_PRICE = new RegExp(String.raw`\b(${PRICED_DRINK})(?![\p{L}\p{N}_])\s+(?:(?:priced|cost(?:s|ing)?)\s+)?(?:(?:for|at)\s+)?(?:${LIMIT}\s*)?$`, "iu");
const PLAN_DRINK_AFTER_PRICE = new RegExp(String.raw`^\s*(?:(?:or less|max(?:imum)?|budget)\s+)?(?:(?:for|per|each)\s+)?(${PRICED_DRINK})(?![\p{L}\p{N}_])`, "iu");
const SUPPORTED_DRINK_SUBJECT = new RegExp(String.raw`^(?:(?:an?|the|each|one|1)\s+)?(?:${PLAN_DRINK_ITEM}|pint\s+of\s+(?:the\s+)?beer|(?:pints?\s+of\s+(?:the\s+)?)?${BEER_NAME})$`, "i");
const EXPLICIT_ROUTE_BUDGET = new RegExp(String.raw`\b(?:(?:pubs?(?:\s+route)?|bars?|stops?|crawl|route|total|per[ -]person)\s+budget|(?:pubs?|crawl|route)\s+total)(?:\s+of)?(?:\s+${LIMIT})?\s*$`, "i");
const ROUTE_BUDGET_PREFIX = new RegExp(String.raw`\b(?:budget|total)(?:\s+of)?(?:\s+${LIMIT})?\s*$`, "i");
const ROUTE_LIMIT_SUFFIX = /^\s*(?:(?:or less|max(?:imum)?|budget)\s+)?(?:per[ -](?:person|head)|each|a head)\b/i;
const ROUTE_LIMIT_PREFIX = new RegExp(String.raw`\b${LIMIT}\s*$`, "i");
// "a £20 crawl", "£20 pub crawl": the figure names the whole crawl, so it is the
// route budget (the planner's "£20 crawl" chip, lib/planBudgetCrawl.ts, says it
// this way). A drink between the figure and the word ("£5 pint crawl") is a
// drink price instead, and PLAN_DRINK_AFTER_PRICE reads it first.
const ROUTE_BUDGET_SUFFIX = /^\s*(?:(?:pub[ -])?crawl|adventure|mystery (?:night|date|tour)|(?:crawl|route|night) budget)\b/i;
const ROUTE_TOTAL_SUFFIX = /^\s*(?:(?:or less|max(?:imum)?|budget)\s+)?(?:(?:in\s+)?total|altogether|all in|for\s+(?:(?:the|a|our)\s+)?(?:(?:whole|entire)\s+)?(?:night|(?:pub[ -])?crawl|route|evening))\b/i;

const BUDGET_END = /^\s*(?:$|[,.;!?&+]|(?:and|with|tonight|today|tomorrow|in|near|around|at|on)\b)/i;

function namesRouteBudget(before: string, after: string): boolean {
  const budget = /^\s*budget\b/i.exec(after);
  return budget ? BUDGET_END.test(after.slice(budget[0].length))
    : /\b(?:(?:i|we)(?:['’]ve got| have(?: got)?)|(?:adventure|mystery (?:night|date|tour)) for)\s*$/i.test(before) && BUDGET_END.test(after);
}

const PLAN_FOOD_SUBJECT = String.raw`(?:each\s+)?(?:(?!(?:${PLAN_PRICE_SUBJECT_BOUNDARY}|\b(?:serves|for|priced|cost(?:s|ing)?|${LIMIT})\b))[^,£;!?])*\b${PLAN_FOOD_ITEM}\b`;
const PLAN_UNTYPED_ITEM_WORD = String.raw`(?!(?:${PLAN_PRICE_SUBJECT_BOUNDARY}|\b(?:serves|for|priced|cost(?:s|ing)?|${LIMIT}|and|plus|an?|one|two|pubs?|bars?|stops?|venues?|crawl|route|budget|total|person|people)\b))[a-z]+`;
const LOCATION_LIST = String.raw`(?:\b(?:and|plus)\b|[+&])\s*(?:${PLAN_FOOD_SUBJECT}|${PRICED_DRINK}\b)`;
const LOCATION_MODIFIER = new RegExp(String.raw`^(?:\b(?:with|serving|serves)\s+${PLAN_FOOD_SUBJECT}\b|(?!${PLAN_PRICE_AMOUNT}|[,;.!?]|${LOCATION_LIST}|\b(?:${LIMIT}|priced|cost(?:s|ing)?|for)\b)[\s\S])*`, "i");
const VENUE_NAME_WORD = String.raw`[A-Z][a-z][a-zA-Z'’]*`;
const VENUE_NAME_PART = String.raw`${VENUE_NAME_WORD}(?:\s+${VENUE_NAME_WORD})*`;
const COORDINATED_VENUE_NAME = new RegExp(String.raw`^\s+(?!(?:The\s+)?(?:Pubs?|Bars?|Stops?)\b)${VENUE_NAME_PART}(?:(?:\s+(?:and|plus)\s+|\s*[+&]\s*)${VENUE_NAME_PART})+\b`);
const SUBJECT_LOCATION = new RegExp(String.raw`(\b(?:${PRICED_DRINK}|${PLAN_FOOD_SUBJECT})\b|${PLAN_PRICE_AMOUNT})(\s+(?!in\s+total\b)${LOCATION_START}\b)`, "gi");
const FOLLOWING_PRICE = new RegExp(String.raw`^\s*(?:(?:priced|cost(?:s|ing)?)\s+)?(?:for\s*)?(?:${LIMIT}\s*)?${PLAN_PRICE_AMOUNT}`, "i");
const LOCATION_FOOD = new RegExp(String.raw`\b${PLAN_FOOD_SUBJECT}`, "i");

function planPriceLocationSpans(value: string): Array<{ start: number; end: number }> {
  const spans: Array<{ start: number; end: number }> = [];
  const locations = new RegExp(SUBJECT_LOCATION);
  let match: RegExpExecArray | null;
  while ((match = locations.exec(value))) {
    const start = match.index + match[1]!.length;
    const nameEnd = locations.lastIndex + (COORDINATED_VENUE_NAME.exec(value.slice(locations.lastIndex))?.[0].length ?? 0);
    let end = nameEnd + LOCATION_MODIFIER.exec(value.slice(nameEnd))![0].length;
    const modifier = value.slice(nameEnd, end);
    const food = LOCATION_FOOD.exec(modifier);
    if (food && FOLLOWING_PRICE.test(value.slice(end))) {
      const amenity = /\b(?:with|serving|serves|where)\b/i.exec(modifier.slice(0, food.index));
      end = nameEnd + (amenity?.index ?? food.index);
    }
    spans.push({ start, end });
    locations.lastIndex = end;
  }
  return spans;
}

export function planPriceSubjectText(value: string): string {
  value = value.replace(/(\d),(?=\d)/g, "$1.");
  // In "max 6 a pint" the unit is explicit. Keep every offset into the original clause.
  value = value.replace(new RegExp(String.raw`(\b${LIMIT}\s*)\s(?=\d+(?:\.\d{1,2})?\s+(?:a|per)\s+pint\b)`, "gi"), "$1£");
  value = value.replace(/\bserving\b/gi, (word: string, index: number) => {
    const before = value.slice(0, index).split(/,(?!\d)|[;!?]|\.(?!\d)/).at(-1) ?? "";
    const after = value.slice(index + word.length);
    const followingClause = after.split(/,(?!\d)|[;!?]|\.(?!\d)/)[0] ?? "";
    const prefix = FOOD_SERVING_PREFIX.exec(before);
    const amount = new RegExp(PLAN_PRICE_AMOUNT, "i");
    const joinedPrice = prefix && /(?:\b(?:and|plus)|[+&])[^,;!?£]*$/i.test(before.slice(0, prefix.index)) && amount.test(before);
    const venueLimit = new RegExp(String.raw`^\bserving\s+${DRINK_SUBJECT}\b\s*${VENUE_ITEM_JOIN}\s*${LIMIT}\s*${PLAN_PRICE_AMOUNT}`, "i").test(word + followingClause);
    if (prefix && !venueLimit && (amount.test(prefix[0]) || amount.test(followingClause) || joinedPrice)) return word;
    const predicate = new RegExp(String.raw`^\s+(?!(?:of|to|for|and|plus|priced|cost(?:s|ing)?|${LIMIT})\b|${PLAN_PRICE_SUBJECT_BOUNDARY}|${PLAN_PRICE_AMOUNT})[a-z0-9]`, "i").test(after);
    return predicate ? "serves " : word;
  });
  const spans = planPriceLocationSpans(value);
  let text = "";
  let offset = 0;
  for (const { start, end } of spans) {
    text += value.slice(offset, start) + " ".repeat(end - start);
    offset = end;
  }
  return text + value.slice(offset);
}

export function planPriceAmounts(query: string): Array<{
  index: number;
  end: number;
  pence: number;
  routeBudget: "explicit" | "limit" | null;
  drink: {
    beforeStart: number | null;
    afterEnd: number | null;
    perServing: boolean;
    supported: boolean;
  } | null;
}> {
  query = planPriceSubjectText(query);
  const amountsMasked = query.replace(new RegExp(PLAN_PRICE_AMOUNT, "gi"), (amount: string) => "£".repeat(amount.length));
  return [...query.matchAll(new RegExp(PLAN_PRICE_AMOUNT, "gi"))].map((amount) => {
    const end = amount.index + amount[0].length;
    const before = query.slice(0, amount.index);
    const after = query.slice(end);
    const explicitRouteBudget = EXPLICIT_ROUTE_BUDGET.test(before);
    const beforeDrink = PLAN_DRINK_BEFORE_PRICE.exec(amountsMasked.slice(0, amount.index));
    const afterDrink = PLAN_DRINK_AFTER_PRICE.exec(after);
    return {
      index: amount.index,
      end,
      pence: Math.round(Number((amount[1] ?? amount[2]!).replace(",", ".")) * 100),
      routeBudget: explicitRouteBudget || (!afterDrink && ROUTE_BUDGET_SUFFIX.test(after)) ? "explicit"
        : ROUTE_BUDGET_PREFIX.test(before) || (!afterDrink && ROUTE_TOTAL_SUFFIX.test(after))
          || (!beforeDrink && !afterDrink && (ROUTE_LIMIT_PREFIX.test(before) || ROUTE_LIMIT_SUFFIX.test(after) || namesRouteBudget(before, after))) ? "limit" : null,
      drink: beforeDrink || afterDrink ? {
        beforeStart: beforeDrink?.index ?? null,
        afterEnd: afterDrink?.[0].length ?? null,
        perServing: /^\s*(?:(?:or less|max(?:imum)?|budget)\s+)?(?:per|a|each)\s+/i.test(afterDrink?.[0] ?? ""),
        supported: [beforeDrink, afterDrink].every((match) => !match || SUPPORTED_DRINK_SUBJECT.test(match[1]!)),
      } : null,
    };
  });
}

export function planPriceLimits(...queries: string[]): {
  pintCeiling: number | null;
  routeBudgetPence: number | null;
} {
  const pintPrices: number[] = [];
  const routePrices: number[] = [];
  for (const query of queries) {
    for (const amount of planPriceAmounts(query)) {
      if (amount.routeBudget) routePrices.push(amount.pence);
      // Pal reads a bare "£6 max" as a pint cap. "£6 max each" is a route budget above.
      else if (amount.drink?.supported ?? /^\s*(?:max(?:imum)?|or less)\b(?!\s+(?:for|per|each)\b)/i.test(query.slice(amount.end))) {
        pintPrices.push(amount.pence);
      }
    }
  }
  return {
    pintCeiling: pintPrices.length ? Math.min(...pintPrices) / 100 : null,
    routeBudgetPence: routePrices.length ? Math.min(...routePrices) : null,
  };
}

const PLAN_ITEM_LIST_JOIN = String.raw`(?:\s*,\s*|\s*\b(?:and|plus)\b\s*|\s*[+&]\s*)(?:(?:an?|one|two)\s+)?`;

function isGenericFoodAmenity(value: string, item: RegExpExecArray): boolean {
  if (item[0].toLowerCase() !== "food") return false;
  const before = value.slice(0, item.index);
  const after = value.slice(item.index + item[0].length);
  const pricedOrBundled = new RegExp(String.raw`^[\s,]*(?:priced|cost(?:s|ing)?|for\s*${PLAN_PRICE_AMOUNT}|(?:and|plus|[+&])\s*(?:(?:an?|one|two)\s+)?${PLAN_DRINK_ITEM})\b`, "i");
  const amenity = new RegExp(String.raw`(?:\b(?:with|serving|serves)\s+|\b(?:serving|serves)\s+(?:(?!${PLAN_PRICE_AMOUNT}|[,;.!?])[\s\S])*(?:\b(?:and|plus)|[+&])\s*)$`, "i");
  return amenity.test(before) && !pricedOrBundled.test(after);
}

function pricedDrinkIncludesMeal(beforeDrink: string, explicitFoodIntent: boolean): boolean {
  const items = [...beforeDrink.matchAll(new RegExp(String.raw`\b(?:${PLAN_FOOD_ITEM}|${PLAN_DRINK_ITEM})\b`, "gi"))].reverse();
  let nextItemStart = beforeDrink.length;
  for (const [index, item] of items.entries()) {
    const join = beforeDrink.slice(item.index + item[0].length, nextItemStart);
    // A comma before a newly priced drink starts its own price phrase.
    if (index === 0 && !/\b(?:and|plus)\b|[+&]/i.test(join)) return false;
    if (/[;.!?]/.test(join)) return false;
    if (index > 0 && !/^[\s,]*(?:(?:and|plus|[+&])\s*)?(?:(?:an?|one|two|three|four|five|six|\d+)\s*)?$/i.test(join)) return false;
    if (new RegExp(String.raw`^${PLAN_FOOD_ITEM}$`, "i").test(item[0])) {
      return !/\b(?:afterwards|later)\b/i.test(join);
    }
    nextItemStart = item.index;
  }
  return explicitFoodIntent
    && new RegExp(String.raw`\b${PLAN_UNTYPED_ITEM_WORD}\s*(?:\b(?:and|plus)|[+&])\s*(?:(?:an?|one|two)\s+)?$`, "i").test(beforeDrink);
}

function pricedDrinkListIncludesMeal(afterDrink: string, explicitFoodIntent: boolean): boolean {
  const item = String.raw`(?:${PLAN_FOOD_SUBJECT}|${explicitFoodIntent ? PLAN_UNTYPED_ITEM_WORD : PLAN_DRINK_ITEM})`;
  const list = new RegExp(String.raw`^(?:${PLAN_ITEM_LIST_JOIN}${item}\b)+`, "i")
    .exec(afterDrink)?.[0] ?? "";
  if (!/\b(?:and|plus)\b|[+&]/i.test(list) || /^[\s,]*(?:afterwards|later)\b/i.test(afterDrink.slice(list.length))) return false;
  return explicitFoodIntent
    ? list.split(/\W+/).some((word) => word && !new RegExp(String.raw`^(?:${PLAN_DRINK_ITEM}|and|plus|an?|one|two)$`, "i").test(word))
    : new RegExp(String.raw`\b${PLAN_FOOD_ITEM}\b`, "i").test(list);
}

function hasIndependentRouteBudgetClause(value: string, budgetClause: string, after: string): boolean {
  return (/^\s*(?:(?:a\s+)?budget(?:\s+of)?|under|below|up to|less than|max(?:imum)?)?\s*$/i.test(budgetClause)
    || new RegExp(String.raw`${PLAN_VENUE_ITEM_LIMIT_PREFIX}$`, "i").test(budgetClause))
    && (/^\s*(?:per\s+person|each)\b/i.test(after)
      || (/\bserves\b/i.test(value) && /^\s*(?:,|$)/.test(after)));
}

function routeBudgetClause(before: string, prices: ReturnType<typeof planPriceAmounts>, priceIndex: number): string {
  const drinkClause = prices.filter((other) => other.drink && other.end <= priceIndex).at(-1);
  const clauses = before.slice(drinkClause ? drinkClause.end + (drinkClause.drink?.afterEnd ?? 0) : 0).split(/,(?!\d)/);
  return drinkClause && clauses.length === 1
    ? (clauses[0] ?? "").replace(/^\s*(?:\b(?:and|plus)\b|[+&])/i, "")
    : clauses.at(-1) ?? "";
}

/** Bind each amount before exempting drink rates or a pub-route budget. */
export function hasMealPriceConstraint(value: string, explicitFoodIntent = false): boolean {
  return planPriceSubjectText(value).split(/[;!?]|\.(?!\d)/).some((value) => {
    const foodItems = [...value.matchAll(new RegExp(String.raw`\b${PLAN_FOOD_ITEM}\b`, "gi"))]
      .filter((item) => !isGenericFoodAmenity(value, item));
    if (!foodItems.length && !explicitFoodIntent) return false;
    const foodAfterPrice = new RegExp(String.raw`^\s*(?:for\s+)?(?!\s|[+&]|(?:with|and|plus|per|each|afterwards|later)\b)${PLAN_FOOD_SUBJECT}`, "i");
    const prices = planPriceAmounts(value);
    return prices.some((price) => {
      const before = value.slice(0, price.index);
      const after = value.slice(price.end);
      if (price.drink?.perServing) return false;
      if (price.drink) {
        const afterDrink = after.slice(price.drink.afterEnd ?? 0);
        if (foodAfterPrice.test(afterDrink)) return true;
        if (price.drink.beforeStart !== null
          && pricedDrinkIncludesMeal(before.slice(0, price.drink.beforeStart), explicitFoodIntent)) return true;
        return pricedDrinkListIncludesMeal(afterDrink, explicitFoodIntent);
      }
      if (foodAfterPrice.test(after)) return true;
      const budgetClause = routeBudgetClause(before, prices, price.index);
      if (/\b(?:pubs?|bars?|stops?|crawl|route)\b/i.test(budgetClause)
        && /\b(?:and|with)\s+(?:a\s+)?budget(?:\s+of)?\s*$/i.test(budgetClause)) return false;
      if (price.routeBudget === "explicit"
        || (price.routeBudget === "limit" && new RegExp(String.raw`^\s*(?:for\s+)?${PLAN_VENUE_AMENITY}`, "i").test(after))) return false;
      if (price.routeBudget === "limit" && hasIndependentRouteBudgetClause(value, budgetClause, after)
        && foodItems.every((item) => /\bserves\b[^,;!?]*$/i.test(value.slice(0, item.index)))) return false;
      if (!foodItems.length && /\b(?:with|serving|serves)\s+food[\s,]*(?:(?:a\s+)?budget(?:\s+of)?|under|below|up to|less than|max(?:imum)?)\s*$/i.test(before)) return false;
      const foodIsLaterPreference = foodItems.length > 0 && foodItems.every((item) =>
        /^[\s,]*(?:afterwards|later)\b/i.test(value.slice(item.index + item[0].length)));
      if (/^\s*(?:per\s+person|each)\b/i.test(after) && foodIsLaterPreference) return false;
      // An unpriced amenity after a drink rate cannot own a later comma-separated route limit.
      if (price.routeBudget === "limit"
        && foodItems.length > 0 && foodItems.every((item) => prices.some((drinkPrice) =>
          drinkPrice.drink && drinkPrice.end < item.index && item.index < before.lastIndexOf(",")
          && /^\s*(?:with|serving|serves)\b/i.test(value.slice(drinkPrice.end, item.index))
          && !/[,;!?£]|\.(?!\d)/.test(value.slice(drinkPrice.end, item.index))))) return false;
      if (price.routeBudget === "limit"
        && foodItems.length > 0 && foodItems.every((item) => item.index > price.index)
        && (/\b(?:pubs?|bars?|stops?|crawl|route)\b/i.test(budgetClause)
          || /^\s*(?:(?:per\s+person|each)\s*)?(?:with\b|,)/i.test(after) || foodIsLaterPreference)) return false;
      return true;
    });
  });
}
