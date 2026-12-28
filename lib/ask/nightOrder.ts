import { namesZeroBeer } from "@/lib/nonAlcoholicDrinks";
import { BEERS } from "@/lib/beers";
import { formatPence } from "@/lib/formatGbp";
import { menuBudget } from "./menuMatching";

const numbers = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const quantity = "(" + numbers.join("|") + "|\\d+)";
function count(value: string) {
  return /^\d+$/.test(value) ? Number(value) : numbers.indexOf(value.toLowerCase());
}

const softs = [
  ["lime and soda", /^(?:lime (?:and|&) soda|soda (?:and|&) lime)$/i],
  ["lemonade", /^(?:r[. ]+white['’]?s |schweppes |fever[ -]tree )?lemonade$/i],
  ["diet coke", /^(?:diet (?:coke|coca[ -]cola)|coca[ -]cola diet)$/i],
  ["coke zero", /^(?:coke|coca[ -]cola) zero(?: sugar)?$/i],
  ["coke", /^(?:coke|coca[ -]cola)(?: original(?: taste)?| classic)?$/i],
  ["pepsi max", /^pepsi max$/i],
  ["pepsi", /^pepsi$/i],
  ["orange juice", /^(?:fresh |freshly squeezed )?orange juice$/i],
  ["apple juice", /^(?:fresh |freshly pressed )?apple juice$/i],
  ["still water", /^(?:[a-z' ]+ )?still (?:mineral )?water$/i],
  ["soda water", /^soda water$/i],
  ["ginger beer", /^(?:fever[ -]tree )?ginger beer$/i],
] as const;

const beverages = [
  ...softs.map(([name]) => name),
  "guinness 0.0",
  "alcohol-free beer",
  ...BEERS.map((beer) => beer.label.toLowerCase()),
];
const items = new RegExp(
  String.raw`\b(?:(?:${quantity}|an?)\s+)?(?:(half pint|pint|half|can|bottle|\d+\s*ml)s?\s+(?:of\s+)?)?(${beverages.map((name) => name.replaceAll(".", "\\.")).join("|")})s?\b`,
  "gi",
);

// Leave any unrecognised part of the order unpriced, even before or after a place.
function hasUnpricedWords(rest: string) {
  return /[\p{L}\d%]/u.test(rest
    .replace(/£\s*\d+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?\s*(?:quid|pounds?)\b/gi, " ")
    .replace(/\b(?:near|around|in|at)(?:\s+(?!(?:and|plus|with|or|without|for|under|below|up|on)\b)[\p{L}’'-]+){1,5}/giu, " ")
    .replace(/\b(?:can|could|i|we|me|us|our|have|get|want|find|where|how|much|does|would|will|costs?|prices?|is|are|the|a|an|my|please|give|show|buy|order|of|rounds?|for|and|plus|with|under|below|within|less|than|no|more|up|to|pounds?|quid|total|budget|cheapest|cheap|pubs?|bars?|serves?|serving|drinks?|do|you|what|today|tonight|tomorrow|now|each|per|head|person)\b/gi, " "));
}

export function orderRequest(text: string) {
  if (/\b(?:cheapest pub|cheapest bar|somewhere cheap|pubs? with|what.*on tap)\b/i.test(text)) return null;
  const query = text
    .replace(/\bguinnesses\b/gi, "Guinness")
    .replace(/\bguinness\s+(?:zero\b|0(?:[.,]0+)?\s*%|0[.,]0+\b|alcohol[ -]?free\b)/gi, "Guinness 0.0")
    .replace(/\bcoca[ -]cola\b/gi, "coke")
    .replace(/\blime & soda\b/gi, "lime and soda");
  const lines = Array.from(query.matchAll(items), (match) => {
    const name = match[3]!.toLowerCase();
    const soft = softs.find(([key]) => key === name);
    const beer = BEERS.find((b) => b.label.toLowerCase() === name);
    return { name, quantity: match[1] ? count(match[1]) : 1, serving: match[2]?.toLowerCase(), soft: soft?.[1], beer };
  });
  if (!lines.some((line) => line.soft) && (lines.length < 2 || !/\b(?:and|round|plus|with)\b|[,&+]/i.test(query)))
    return null;
  if (/\b(?:food|menu|burger|meal|deal|calories|cocktail|mocktail|wine list|recipe|roast)\b/i.test(query)) return null;
  if (lines.length === 1 && !/\b(?:near|around|under|below|cheap\w*|within|up to|in|less than)\b/i.test(query)) return null;
  const rest = query.replace(items, "#");
  const unclear = namesZeroBeer(rest) || /%|#\s*0\b/.test(rest) || hasUnpricedWords(rest) || /\b(?:without|except|instead|or)\b/i.test(query);
  return { kind: "order", lines, unclear } as const;
}

function partyMatch(text: string) {
  return (
    text.match(new RegExp(String.raw`\b${quantity}\s+(?:people|of us|guests|friends|mates|adults)\b`, "i")) ??
    text.match(
      new RegExp(
        String.raw`\b(?:for|party of|group of|there are|we are|we're)\s+${quantity}\b(?!\s*(?:quid|pounds?|am|pm)\b|:)`,
        "i",
      ),
    )
  );
}

export function partySize(text: string) {
  const size = partyMatch(text);
  return size ? count(size[1]!) : null;
}

export function eveningRequest(text: string) {
  const rounds = text.replace(/£\s*\d+(?:\.\d+)?/g, " ").match(new RegExp(String.raw`\b${quantity}\s+(?:rounds?|pints? each)\b`, "i"));
  if (
    !rounds ||
    !/\b(?:dinner|food|meals?|burgers?|pizzas?|roasts?|lunch|night out|whole night|each|per person|of us)\b/i.test(text)
  )
    return null;
  const party = partyMatch(text);
  const people = party ? count(party[1]!) : null;
  const drinks = [...text.matchAll(items)];
  const beer = BEERS.find(b => b.label.toLowerCase() === drinks[0]?.[3]?.toLowerCase());
  const rest = text.replace(items, "#").replace(rounds[0], " ")
    .replace(party?.[0] ?? "", " ")
    .replace(/\bat\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?\b/i, " ")
    .replace(/\b(?:people|guests?|friends?|mates?|adults?|party|group|there|pints?|beers?|food|burgers?|pizzas?|roasts?|meals?|lunch|dinner|night|out|whole|on|monday|tuesday|wednesday|thursday|friday|saturday|sunday|am|pm)\b/gi, " ");
  const unclear = namesZeroBeer(text) || /\bat\s+\p{L}/iu.test(rest) || drinks.length > 1 || (drinks.length === 1 && (!beer || Boolean(drinks[0]?.[1]) ||
    Boolean(drinks[0]?.[2] && drinks[0]?.[2]?.toLowerCase() !== "pint"))) || hasUnpricedWords(rest);
  return {
    kind: "evening",
    beer,
    unclear,
    rounds: count(rounds[1]!),
    people,
    meal: text.match(/\b(burger|pizza|roast|food|meal|dinner|lunch)s?\b/i)?.[1]?.toLowerCase(),
  } as const;
}

export function spendLimit(query: string) {
  const amount =
    menuBudget(query.replace(/\b(?:budget of|for|have|got|budget)\s+(?=£|\d+(?:\.\d+)?\s*(?:quid|pounds?)\b)/i, "up to ")) ??
    menuBudget(query.replace(/£|\b\d+(?:\.\d+)?\s*(?:quid|pounds?)\b/i, "up to $&"));
  return { amount, each: /(?:£\s*\d+(?:\.\d+)?|\d+ (?:quid|pounds?))\s*(?:each|a head|per (?:person|head))\b/i.test(query) };
}

export function splitCost(total: number, people: number) {
  const low = Math.floor(total / people);
  const extra = total % people;
  const share = extra
    ? `${extra} pay ${formatPence(low + 1)}, ${people - extra} pay ${formatPence(low)}`
    : `${formatPence(low)} each`;
  return `${formatPence(total)} for ${people} · ${share}`;
}
