import "server-only";
import { listEnabledCities } from "@/lib/cities";
import { PLAN_TIME_WINDOWS, londonDateTimeInputFromIso } from "@/lib/planIntake";
import { PLATFORM_CLIENT_IP_HEADERS, FORWARDED_FOR_HEADER } from "@/lib/clientIpTrust";
import { NightArchitectError, type EveningInput } from "@/lib/chatgpt/server";

const GUEST = /(?:daughter|son|brother|sister|friend|guest|niece|nephew)/;
const UNDER_18 = /(?:under 18|1[0-7]|[1-9])/;
const AGE_INTRO = /(?:i am|i'm|(?:we are|we're)(?: all| both)?(?: aged)?|one of us is|ages?|(?:group|people|friends|guests) aged)/;
const GUEST_INTRO = /(?:,? (?:who is|who's|is)(?: aged)?| aged|,)/;
const PARENTHETICAL_AGE = new RegExp(String.raw`\b(${GUEST.source}) ?\( ?(?:aged? )?(${UNDER_18.source})(?: years? old)? ?\)`, "g");
const NOT_AN_AGE = /[.%]\d| ?%| (?:adults?|people|friends?|of us|minutes?|hours?|miles?|km|pounds?|pubs?|pints?|stops? (?:away|from|ahead|behind))\b/;

const YOUNG_GUEST = [
  /\b(?:teen(?:age|ager)?s?|minors|kids?|child(?:ren)?|under ?18s|u18s?)\b/g,
  /\bminor(?=$|[,.!?]| (?:in|with|and|joining|on|visiting|coming|attending)\b)/g,
  new RegExp(String.raw`\b(?:${AGE_INTRO.source}|${GUEST.source}${GUEST_INTRO.source}) ${UNDER_18.source}\b(?!${NOT_AN_AGE.source})`, "g"),
  /\b(?:for|with|includes?|someone|people|guests|anyone) under 18\b(?=$|[,.!?](?!\d)| (?:in|with|and|joining|on)\b)/g,
  /\b(?:[1-9]|1[0-7]) ?(?:year olds?|yo)\b(?! (?:pub|bar|venue|inn|whisky|whiskey|building)s?\b)/g,
];
const EXCLUDED_BEFORE = /\b(?:no|not|without|excluding)(?: (?:any|the|our|my|a|anyone|bringing|including)){0,3} (?:\d{1,2}(?: ?(?:year olds?|yo))?(?:, ?|,? (?:and|or) ))*$/;
const EXCLUDED_AFTER = /^ (?:free|excluded)\b|^(?: years? old)?,? (?:(?:is |are )?not|isn't|aren't) (?:coming|attending|joining)\b/;

function includesUnder18s(request: string): boolean {
  const text = request.toLowerCase().replace(/[-‐‑–]/g, " ").replace(/’/g, "'").replace(/\s+/g, " ")
    .replace(PARENTHETICAL_AGE, "$1 aged $2");
  for (const pattern of YOUNG_GUEST) {
    for (const match of text.matchAll(pattern)) {
      const before = text.slice(0, match.index);
      const after = text.slice(match.index + match[0].length);
      if (/, (?:under 18|\d+)$/.test(match[0]) && !/^(?:[,.!?]|$| years old\b)/.test(after)) continue;
      if (/^we(?: are|'re) \d+$/.test(match[0]) && /^ visiting\b/.test(after)) continue;
      if (!EXCLUDED_BEFORE.test(before) && !EXCLUDED_AFTER.test(after)) return true;
    }
  }
  return false;
}

/** Adapt the public tool to the existing planner without forwarding account credentials. */
export async function generatePublicEvening(
  input: EveningInput, caller: Request, generate: (request: Request) => Promise<Response>,
): Promise<Record<string, unknown>> {
  const headers = new Headers({ "content-type": "application/json" });
  for (const key of [...PLATFORM_CLIENT_IP_HEADERS, FORWARDED_FOR_HEADER]) {
    const value = caller.headers.get(key);
    if (value) headers.set(key, value);
  }
  const under18s = includesUnder18s(input.request);
  const drinkContext = under18s ? { zeroProof: true, drinkCategory: null } : {};
  const body: Record<string, unknown> = {
    query: input.request, cityId: listEnabledCities().find(city =>
      input.request.toLowerCase().split(/[^a-z]+/).includes(city.id))?.id ?? "london",
    context: { stopCount: 3, ...drinkContext, ...(input.budgetPence !== undefined ? { budgetLimitPence: input.budgetPence } : {}) },
  };
  if (input.startsAt) {
    const local = londonDateTimeInputFromIso(input.startsAt);
    const clock = local?.slice(11, 16);
    const option = clock ? [...PLAN_TIME_WINDOWS].reverse().find((window) => window.end === null
      ? clock >= window.start || clock < "04:00"
      : clock >= window.start && clock < window.end) : null;
    if (!option) throw new NightArchitectError("Choose a start between 17:30 and 04:00 London time for an evening plan.");
    body.intake = {
      version: 1, area: null, groupSize: null, stopCount: 3,
      budget: input.budgetPence === undefined ? null : { tier: "value", limitPence: input.budgetPence },
      timeWindow: { id: option.id, start: option.start, end: null, exactStartIso: new Date(input.startsAt).toISOString() },
      accessibilityNeeds: [],
      skipped: ["area", "group-size", "accessibility", ...(input.budgetPence === undefined ? ["budget"] : [])],
    };
  }
  const request = new Request("https://pubmaxxing.com/api/plans/generate", {
    method: "POST", headers, body: JSON.stringify(body), signal: caller.signal,
  });
  const response = await generate(request);
  const payload: unknown = await response.json();
  if (!response.ok) {
    const message = payload && typeof payload === "object" && "error" in payload && typeof payload.error === "string"
      ? payload.error.slice(0, 500) : "The planner is unavailable. Try again shortly.";
    const refusal = payload as Record<string, unknown>;
    throw new NightArchitectError(message, refusal.retryable === true, typeof refusal.code === "string" ? refusal.code : "REQUEST_UNSUPPORTED");
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("Invalid planner response");
  const plan = payload as Record<string, unknown>;
  if (!under18s) return plan;
  const context = plan.inferredContext;
  return {
    ...plan,
    under18s,
    inferredContext: { ...(context && typeof context === "object" ? context : {}), ...drinkContext },
  };
}
