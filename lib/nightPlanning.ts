import { cleanEventSchedule, type EventSchedule } from "@/lib/planEventSchedule";
import { planBeerById, planServing, type PlanDrink } from "@/lib/planDrinkServing";
import { planPriceLimits, withoutPlanBeerNames } from "@/lib/planPriceLimits";
import { formatGbp } from "@/lib/formatGbp";
import { isDrinkCategory, type DrinkCategory } from "@/lib/drinks";
import { londonHour } from "@/lib/londonHour";
import { NIGHT_SERVICE_END_HOUR, NIGHT_SERVICE_START_HOUR } from "@/lib/nightServiceHours";
import { NIGHT_AREAS, type NightAreaSlug } from "@/lib/nightAreas";
import { isNightAreaSlug } from "@/lib/nightAreaSlugs";
import { areaFromNamedFocus, focusForArea, isNightAreaFocus, nightAreaFocusFromQuery, nightAreaFocusLabel, type NightAreaFocus } from "@/lib/nightAreaFocus";
import { MILK_DRINK, PLAN_DRINK_REFUSAL, planDrinkRequest } from "@/lib/planDrinkRequest";
import { tubeIsARouteRule } from "@/lib/planGetHome";
import { cleanText } from "@/lib/textClean";
import {
  DEFAULT_PLAN_STOP_COUNT,
  inferPlanStopCount,
  normalizePlanStopCount,
  type PlanStopCount,
} from "@/lib/planStopCount";

const DAYPARTS = ["daytime", "after_work", "evening", "late_night", "get_home"] as const;
export type Daypart = (typeof DAYPARTS)[number];
export { type NightAreaSlug };
const PARTY_TYPES = ["solo", "friends", "work"] as const;
export type PartyType = (typeof PARTY_TYPES)[number];
const BUDGETS = ["value", "standard", "treat"] as const;
export type Budget = (typeof BUDGETS)[number];

export type PlanEditDetails = { title: string; startTime: string; note?: string | null; drinkCategory?: DrinkCategory | null };

export function cleanPlanEditDetails(value: unknown): PlanEditDetails | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const title = cleanText(row.title, 80);
  const startTime = typeof row.startTime === "string" && Number.isFinite(Date.parse(row.startTime))
    ? new Date(row.startTime).toISOString()
    : null;
  const note = row.note === null ? null : row.note === undefined
    ? undefined
    : typeof row.note === "string" ? cleanText(row.note, 500) : undefined;
  const drinkCategory = row.drinkCategory === null ? null : row.drinkCategory === undefined
    ? undefined
    : isDrinkCategory(row.drinkCategory) ? row.drinkCategory : false;
  if (!title || !startTime || (row.note !== null && row.note !== undefined && typeof row.note !== "string") || drinkCategory === false) return null;
  return {
    title,
    startTime,
    ...(note !== undefined ? { note } : {}),
    ...(drinkCategory !== undefined ? { drinkCategory } : {}),
  };
}

export type NightContext = PlanDrink & {
  eventSchedule?: EventSchedule;
  nightArea: NightAreaSlug | null;
  /** The place the reader named inside `nightArea`, such as Soho. Missing or null means the whole area. */
  areaFocus?: NightAreaFocus | null;
  daypart: Daypart;
  partyType: PartyType;
  groupSize: number | null;
  /** Requested pub stops. Missing legacy context means the default three. */
  stopCount?: PlanStopCount;
  budget: Budget;
  /** Explicit per-person budget for the three-stop route. Never inferred from profile history. */
  budgetLimitPence: number | null;
  /**
   * Soft-prefer pubs that join the first-party J D Wetherspoon directory.
   * Never a hard filter: areas with few Spoons must still return three stops.
   */
  wetherspoonsPreferred: boolean;
  atmosphere: string[];
  foodNeeds: string[];
  accessibility: string[];
  transportConstraints: string[];
};

const DIET_ALLERGEN = "(?:gluten|nuts?|peanuts?|dairy|milk|lactose|eggs?|soy|soya|sesame|shellfish|wheat)";
const ALLERGEN_JOIN = /\s*,\s*(?:(?:and|or)\s+)?|\s+(?:and|or|&)\s+/;
const FREE_SUFFIX = /[ \u2010\u2011-]free\b/;
const REFUSED_DRINK = String.raw`${PLAN_DRINK_REFUSAL.source}(?!\s+${DIET_ALLERGEN}\b)`;
const DRINK_CHOICE = String.raw`(?:for (?:me|us|him|her|them)\s+)?(?:to drink|as a drink|${REFUSED_DRINK})`;
const SEPARATE_NEED = String.raw`(?:${FREE_SUFFIX.source}|\s+(?:allerg(?:y|ies)|intolerance|${DRINK_CHOICE})\b)`;
const ALLERGEN_LIST = String.raw`${DIET_ALLERGEN}(?:(?:\s*,\s*(?:(?:and|or)\s+)?${DIET_ALLERGEN}(?!\s+for\b)|\s+(?:and|or|&)\s+${DIET_ALLERGEN})\b(?!${SEPARATE_NEED}))*`;
// A comma alone starts a separate need in “tea with milk, nut allergy”.
// A list before “allergies” needs a final conjunction, as in “milk, nut and wheat”.
const FOOD_STATEMENT = /(?:^|[,;:!?]|\b(?:and|plus|but))\s*(?:(?:i|we|they)(?:\s+(?:both|all))?\s+have\s+)?/;
const FOOD_CUE = /\b(?:with|including|has|got|history of|(?:people|guests|friends|mates) have|my|our|their|his|her)\s+/;
const FOOD_LIST_START = `(?<=(?:${FOOD_STATEMENT.source}|${FOOD_CUE.source})(?:(?:an?|severe)\\s+)?)`;
const MILK_IN_DRINK = new RegExp(String.raw`(?<=${MILK_DRINK.source}\s+with\s+)milk\s*,`);
const BEFORE_ALLERGY = `(?:${FOOD_LIST_START}(?!${MILK_IN_DRINK.source})${ALLERGEN_LIST},?\\s+(?:and|or|&)\\s+)?${DIET_ALLERGEN}`;
const DIET_WORD = new RegExp(
  `\\b(?:(vegan|vegetarian|pescatarian|halal|kosher)s?|(coeliac|celiac)|(${DIET_ALLERGEN})${FREE_SUFFIX.source}`
    + `|(?:without|no|avoid|free\\s+(?:of|from))\\s+(${DIET_ALLERGEN})`
    + `|(${BEFORE_ALLERGY})\\s+(?:allerg(?:y|ies|ic)|intoleran(?:t|ce))`
    + `|(allerg(?:y|ies|ic|en|ens)|intoleran(?:t|ce))(?:\\s+(?:to|of)\\s+(${ALLERGEN_LIST}))?)\\b`,
  "gi",
);

function allergenFree(word: string): string {
  const singular = word === "nuts" || word === "peanuts" || word === "eggs" ? word.slice(0, -1) : word;
  return `${singular === "soya" ? "soy" : singular}-free`;
}

/**
 * Keep dietary needs in the order the reader names them. The menu warning
 * uses the first need. Use "allergy" when the parser recognises an allergy
 * or intolerance but cannot identify the allergen.
 */
export function planDietaryNeeds(...texts: readonly string[]): string[] {
  const needs = new Set<string>();
  for (const text of texts) {
    for (const match of text.toLowerCase().matchAll(DIET_WORD)) {
      const [, diet, coeliac, freeOf, withoutOf, foods, allergy, targets] = match;
      const list = foods ?? targets;
      if (list) {
        // Keep the generic label for “allergic to nuts”. “Nut allergy” already maps to nut-free.
        for (const food of list.split(ALLERGEN_JOIN)) {
          needs.add(targets && food !== "milk" ? "allergy" : allergenFree(food));
        }
        continue;
      }
      const allergen = freeOf ?? withoutOf;
      const need = diet
        ?? (coeliac ? "gluten-free" : undefined)
        ?? (allergen ? allergenFree(allergen) : undefined)
        ?? (allergy ? "allergy" : undefined);
      if (need) needs.add(need);
    }
  }
  return [...needs];
}

/**
 * Transport words, as preferences that never refuse a route: walking is the
 * optimiser's own leg rule, and a tube, underground or station word
 * soft-prefers pubs near a station.
 */
function transportPreferences(lower: string): string[] {
  const tube = tubeIsARouteRule(lower)
    || /\bunderground\b|\bnear (?:an? |the )?(?:tube |train |rail )?stations?\b/.test(lower);
  return [...(tube ? ["tube"] : []), ...(/walk/.test(lower) ? ["walking"] : [])];
}

export type ContextReason = { field: keyof NightContext; evidence: string; explanation: string };
export type InferredNightContext = { context: NightContext; confidence: number; reasons: ContextReason[] };

const AREA_LABELS = NIGHT_AREAS
  .flatMap((area) => [area.name, ...area.aliases].map((label) => ({ slug: area.slug, label })))
  .sort((a, b) => b.label.length - a.label.length);

function defaultDaypart(now: Date): Daypart {
  const hour = londonHour(now);
  // The small hours (past midnight, before the daytime cutoff) are still last
  // night's late_night, not the next day's daytime — check them before the
  // hour < 16 daytime band so they cannot be swallowed by it.
  if (hour < NIGHT_SERVICE_END_HOUR) return "late_night";
  if (hour < NIGHT_SERVICE_START_HOUR) return "daytime";
  if (hour < 19) return "after_work";
  if (hour < 23) return "evening";
  return "get_home";
}

const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8 };

/** Names the chain in free text (Wetherspoon / Wetherspoons / Spoons). */
const WETHERSPOONS_QUERY_PATTERN = /\bwetherspoons?\b|\bspoons\b/i;

function requestedDrinkCategory(category: DrinkCategory | null, zeroProof: boolean, reasons: ContextReason[]): DrinkCategory | null {
  // Zero-proof intent hides alcoholic lanes, but an explicit Soft drinks request stays a specific choice.
  if (zeroProof && category !== "soft-drink") return null;
  if (category) {
    reasons.push({ field: "drinkCategory", evidence: category, explanation: "Matched the requested drink category." });
  }
  return category;
}

function inferNightArea(query: string, reasons: ContextReason[]): Pick<NightContext, "nightArea" | "areaFocus"> {
  const lower = query.toLocaleLowerCase();
  const areaMatch = AREA_LABELS.find(({ label }) => lower.includes(label.toLocaleLowerCase())) ?? areaFromNamedFocus(query);
  if (areaMatch) reasons.push({ field: "nightArea", evidence: areaMatch.label, explanation: "Matched the requested area." });
  const areaFocus = nightAreaFocusFromQuery(areaMatch?.slug ?? null, query);
  if (areaFocus) {
    reasons.push({ field: "areaFocus", evidence: nightAreaFocusLabel(areaFocus), explanation: "Matched the place named inside the area." });
  }
  return { nightArea: areaMatch?.slug ?? null, ...(areaFocus ? { areaFocus } : {}) };
}

export function inferNightContext(rawQuery: unknown, now = new Date()): InferredNightContext {
  const query = cleanText(rawQuery, 500);
  const lower = query.toLocaleLowerCase();
  const reasons: ContextReason[] = [];
  const area = inferNightArea(withoutPlanBeerNames(query), reasons);

  let daypart = defaultDaypart(now);
  // Explicit clock words win over occasion language. Coffee / catch-up / Spoons
  // are daytime occasions only when no stronger time-of-day word is present.
  const daypartMatchers: Array<[Daypart, RegExp, string]> = [
    ["after_work", /after[ -]?work|leaving do/, "after work"],
    ["get_home", /get home|last train|heading home/, "get home"],
    ["late_night", /late[ -]?night|after midnight/, "late night"],
    ["evening", /evening|tonight/, "evening"],
    ["daytime", /daytime|lunch|afternoon|brunch|\bcoffee\b|catch[ -]?up/, "daytime"],
  ];
  const explicitDaypart = daypartMatchers.find(([, pattern]) => pattern.test(lower));
  if (explicitDaypart) {
    daypart = explicitDaypart[0];
    reasons.push({ field: "daypart", evidence: explicitDaypart[2], explanation: "Matched the requested time of day." });
  }

  const spoonsMentioned = WETHERSPOONS_QUERY_PATTERN.test(lower);
  // Spoons is a value chain with no generate-time hard filter: when the query
  // names it and no clock word won above, stick daytime + value so the chill
  // Spoons occasion still shapes ranking (see chip honesty tests).
  if (!explicitDaypart && spoonsMentioned) {
    daypart = "daytime";
    reasons.push({ field: "daypart", evidence: "Wetherspoons", explanation: "Spoons outing defaults to daytime when no clock word is stated." });
  }

  const numeric =
    lower.match(/\b(\d{1,2})\s*(?:of us|people|mates|friends)\b/) ??
    lower.match(/\b(?:for|party of|group of)\s+(\d{1,2})\b/);
  const word = Object.entries(NUMBER_WORDS).find(([label]) =>
    new RegExp(`\\b(?:${label}\\s+(?:of us|people|mates|friends)|(?:for|party of|group of)\\s+${label})\\b`).test(lower),
  );
  const groupSize = numeric ? Number(numeric[1]) : word?.[1] ?? null;
  if (groupSize) reasons.push({ field: "groupSize", evidence: numeric?.[1] ?? (word?.[0].replace(/^./, (c) => c.toUpperCase()) ?? ""), explanation: "Matched the stated group size." });

  const stopCount = inferPlanStopCount(lower);
  if (stopCount !== DEFAULT_PLAN_STOP_COUNT) {
    reasons.push({ field: "stopCount", evidence: `${stopCount} stops`, explanation: "Matched the requested number of stops." });
  }

  const partyType: PartyType = /colleague|team|work social|leaving do/.test(lower) ? "work" : /solo|just me|on my own/.test(lower) ? "solo" : "friends";
  const budget: Budget = /cheap|budget|value|not pricey|wetherspoons?|\bspoons\b/.test(lower)
    ? "value"
    : /special|splash out|treat/.test(lower)
      ? "treat"
      : "standard";
  const budgetLimitPence = planPriceLimits(query).routeBudgetPence;
  if (budgetLimitPence) reasons.push({ field: "budgetLimitPence", evidence: formatGbp(budgetLimitPence / 100), explanation: "Matched the explicit per-person route budget." });
  const atmosphere = ["quiet", "lively", "historic", "cosy", "sports", "music", "garden"].filter((value) => lower.includes(value));
  // Chill is the everyday synonym for quiet on describe-first chips; ranking
  // only scores the closed "quiet" token, so map rather than invent a new one.
  if (/\bchill\b/.test(lower) && !atmosphere.includes("quiet")) atmosphere.push("quiet");
  const foodNeeds = ["kebab", "pizza", "chips"].filter((value) => lower.includes(value));
  for (const need of planDietaryNeeds(lower)) if (!foodNeeds.includes(need)) foodNeeds.push(need);
  // Bare "food" marks the outing as food-aware for ranking and endings. It is
  // not a cuisine filter (lateFood drops this non-specific tag).
  if (/\bfood\b/.test(lower) && !foodNeeds.includes("food")) foodNeeds.push("food");
  const accessibility = /wheelchair|step[- ]free|accessible/.test(lower) ? ["step-free"] : [];
  // Each word the reader names, not the first one that matches: a tube used to
  // win a ternary and take the walk rule out of the record with it, so "walk
  // between stops, then home by tube" routed while the same sentence without
  // the tube failed closed. A whole word on the tube arm, because "YouTube" is
  // no transport at all, and only a tube named as the WAY HOME is dropped from
  // the route rules, which lib/planGetHome.ts decides.
  const transportConstraints = transportPreferences(lower);
  const { category, zeroProof, serving } = planDrinkRequest(query.replace(DIET_WORD, "dietary"));
  const drinkCategory = requestedDrinkCategory(category, zeroProof, reasons);
  if (serving) reasons.push({ field: "drinkServing", evidence: serving, explanation: "Matched the requested serving." });
  const wetherspoonsPreferred = spoonsMentioned;
  if (wetherspoonsPreferred) {
    reasons.push({
      field: "wetherspoonsPreferred",
      evidence: "Wetherspoons",
      explanation: "Soft-prefers pubs matched to the first-party J D Wetherspoon directory.",
    });
  }

  return {
    context: {
      ...area,
      daypart,
      partyType,
      groupSize,
      stopCount,
      budget,
      budgetLimitPence,
      zeroProof,
      drinkCategory,
      ...(serving ? { drinkServing: serving } : {}),
      wetherspoonsPreferred,
      atmosphere,
      foodNeeds,
      accessibility,
      transportConstraints,
    },
    confidence: area.nightArea ? 0.86 : 0.62,
    reasons,
  };
}

// Owned by the slug leaf so a caller that only validates a slug skips this
// module's graph; re-exported so the planner's callers keep one door.
export { isNightAreaSlug };

export function isDaypart(value: unknown): value is Daypart {
  return typeof value === "string" && (DAYPARTS as readonly string[]).includes(value);
}

export function isPartyType(value: unknown): value is PartyType {
  return typeof value === "string" && (PARTY_TYPES as readonly string[]).includes(value);
}

export function isBudget(value: unknown): value is Budget {
  return typeof value === "string" && (BUDGETS as readonly string[]).includes(value);
}

function cleanContextList(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  return value
    .filter((item): item is string => typeof item === "string")
    .slice(0, 8)
    .map((item) => cleanText(item, 40))
    .filter(Boolean);
}

export function cleanNightContextPatch(value: unknown): Partial<NightContext> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const drinkServing = planServing(row.drinkServing);
  if (row.drinkServing != null && !drinkServing) return null;
  const beer = planBeerById(row.beerId);
  if (row.beerId != null && !beer) return null;
  const atmosphere = cleanContextList(row.atmosphere);
  const foodNeeds = cleanContextList(row.foodNeeds);
  const accessibility = cleanContextList(row.accessibility);
  const transportConstraints = cleanContextList(row.transportConstraints);

  return {
    ...(row.nightArea === null || isNightAreaSlug(row.nightArea) ? { nightArea: row.nightArea } : {}),
    ...(row.areaFocus === null || isNightAreaFocus(row.areaFocus) ? { areaFocus: row.areaFocus } : {}),
    ...(isDaypart(row.daypart) ? { daypart: row.daypart } : {}),
    ...(isPartyType(row.partyType) ? { partyType: row.partyType } : {}),
    ...(row.groupSize === null
      ? { groupSize: null }
      : typeof row.groupSize === "number" && row.groupSize >= 1 && row.groupSize <= 30
        ? { groupSize: Math.floor(row.groupSize) }
        : {}),
    ...(row.stopCount === undefined
      ? {}
      : { stopCount: normalizePlanStopCount(row.stopCount) }),
    ...(isBudget(row.budget) ? { budget: row.budget } : {}),
    ...(row.budgetLimitPence === null
      ? { budgetLimitPence: null }
      : typeof row.budgetLimitPence === "number" && Number.isInteger(row.budgetLimitPence) && row.budgetLimitPence >= 500 && row.budgetLimitPence <= 50_000
        ? { budgetLimitPence: row.budgetLimitPence }
        : {}),
    ...(beer ? { beerId: beer.id } : row.beerId === null ? { beerId: null } : {}),
    ...(row.drinkServing === null || drinkServing ? { drinkServing } : {}),
    ...(typeof row.zeroProof === "boolean" ? { zeroProof: row.zeroProof } : {}),
    ...(row.drinkCategory === null || isDrinkCategory(row.drinkCategory) ? { drinkCategory: row.drinkCategory } : {}),
    ...(typeof row.wetherspoonsPreferred === "boolean" ? { wetherspoonsPreferred: row.wetherspoonsPreferred } : {}),
    ...(atmosphere ? { atmosphere } : {}),
    ...(foodNeeds ? { foodNeeds } : {}),
    ...(accessibility ? { accessibility } : {}),
    ...(transportConstraints ? { transportConstraints } : {}),
  };
}

export function cleanNightContext(value: unknown): NightContext | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  // A hand-picked Plan can name a drink without choosing a route area.
  if (row.nightArea !== null && !isNightAreaSlug(row.nightArea)) return null;
  if (!isDaypart(row.daypart)) return null;
  if (!isPartyType(row.partyType)) return null;
  if (!isBudget(row.budget)) return null;
  const drinkServing = planServing(row.drinkServing);
  if (row.drinkServing != null && !drinkServing) return null;
  const beer = planBeerById(row.beerId);
  if (row.beerId != null && !beer) return null;
  const areaFocus = focusForArea(row.nightArea, row.areaFocus);
  const eventSchedule = cleanEventSchedule(row.eventSchedule);
  return {
    ...(eventSchedule && { eventSchedule }),
    nightArea: row.nightArea,
    ...(areaFocus ? { areaFocus } : {}),
    daypart: row.daypart as Daypart,
    partyType: row.partyType as PartyType,
    groupSize: typeof row.groupSize === "number" && row.groupSize >= 1 && row.groupSize <= 30 ? Math.floor(row.groupSize) : null,
    stopCount: normalizePlanStopCount(row.stopCount),
    budget: row.budget as Budget,
    budgetLimitPence: typeof row.budgetLimitPence === "number" && Number.isInteger(row.budgetLimitPence) && row.budgetLimitPence >= 500 && row.budgetLimitPence <= 50_000
      ? row.budgetLimitPence
      : null,
    zeroProof: row.zeroProof === true,
    ...(beer ? { beerId: beer.id } : {}),
    ...(drinkServing ? { drinkServing } : {}),
    drinkCategory: isDrinkCategory(row.drinkCategory) ? row.drinkCategory : null,
    wetherspoonsPreferred: row.wetherspoonsPreferred === true,
    atmosphere: cleanContextList(row.atmosphere) ?? [],
    foodNeeds: cleanContextList(row.foodNeeds) ?? [],
    accessibility: cleanContextList(row.accessibility) ?? [],
    transportConstraints: cleanContextList(row.transportConstraints) ?? [],
  };
}

/** What a saved night asks a new route for. A saved context also holds the host's note and event times, which the generator refuses. */
export function routeRequestContext(saved: NightContext): NightContext {
  const asked = { ...(cleanNightContext(saved) ?? saved) };
  delete asked.eventSchedule;
  return asked;
}
