import { calculateCrawlCost, parsePriceToPence } from "@/lib/crawlCostCalculator";
import { NON_PINT_DRINK_RE } from "@/lib/ask/requestPolicy";
import { formatPence } from "@/lib/formatGbp";

const AMOUNT = String.raw`(?:£\s*(\d{1,3}(?:\.\d{1,2})?)(?!\d|[.,]\d)|(\d{1,3}(?:\.\d{1,2})?)\s*(?:quid|pounds?)\b)`;
const LIMIT = String.raw`(?:under|below|up to|max(?:imum)?|for)`;
const ORDER = String.raw`(?: of [a-z0-9'-]+(?: [a-z0-9'-]+){0,2}?)?`;
const PARTY = String.raw`(?: for (?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|twelve)(?: of us| people| mates)?)?`;
const ROUND_FIRST = new RegExp(String.raw`\bround\b${ORDER}${PARTY}\s+(?:for\s+)?(?:${LIMIT}\s*)?${AMOUNT}`, "i");
const PRICE_FIRST = new RegExp(String.raw`(?:\b${LIMIT}\s*)?(?<![\d.])${AMOUNT}\s+(?:max\s+)?(?:for\s+)?(?:a\s+|the\s+)?round\b(?=\s+(?:for|of|in|near|at|and|where|around|with|tonight|by)\b|[.,!?]|\s*$)`, "i");

export type RoundBudget = { pence: number; people: number | null };

export function roundAmount(text: string): number | undefined {
  if (!/\bround\b/i.test(text)) return undefined;
  const match = text.match(ROUND_FIRST) ?? text.match(PRICE_FIRST);
  if (!match || /^\s*(?:each|a head|per person|per pint|a pint)\b/i.test(text.slice((match.index ?? 0) + match[0].length))) return undefined;
  const pence = parsePriceToPence(match[1] ?? match[2]!);
  return /\b(?:under|below)\b/i.test(match[0]) ? pence - 1 : pence;
}

export function withRoundHeadcount(reply: string, prior?: string): string {
  if (!prior || roundAmount(prior) === undefined) return reply;
  const count = reply.trim().match(/^(?:for |there are |we are |we're )?(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|twelve)(?: of us| people| mates| pax)?[.!]?$/i);
  return count ? `${count[1]} of us, ${prior}` : reply;
}

export function withoutRoundAmount(text: string): string {
  return text.replace(ROUND_FIRST, " ").replace(PRICE_FIRST, " ");
}

export function roundClarification(round: RoundBudget | undefined, query: string, namedDrink: boolean, beer?: string): string | null {
  if (!round) return null;
  if (beer) return round.people ? null : "How many people are in the round?";
  if (namedDrink || NON_PINT_DRINK_RE.test(query) || /\b(?:round of (?!pints?\b|beers?\b)|ciders?|halves|bottles?|cans|mocktails?|mixed round|softs?)\b/i.test(query)) {
    return "For specific drinks, compare your order in Plan. Choose each drink and serving to check the total.";
  }
  if (!round.people) return "How many people are in the round? Try “Four of us in Soho, £20 for a round”.";
  return null;
}

export function roundTotal(round: RoundBudget, price: number): number | null {
  if (!round.people) return null;
  const cost = calculateCrawlCost({ people: round.people, pricePence: Math.round(price * 100), stops: 1, drinksPerStop: 1 });
  return cost.ok && cost.roundPence <= round.pence ? cost.roundPence : null;
}

export function roundLine(round: RoundBudget | undefined, price: number | null): string {
  if (!round || price === null) return "";
  const total = roundTotal(round, price);
  return total === null ? "" : `${round.people} ${round.people === 1 ? "pint" : "pints"} ${formatPence(total)}`;
}
