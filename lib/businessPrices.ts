import type { OperatorProposalStatus } from "@/lib/operatorProposals";
import { formatGbp } from "@/lib/formatGbp";

/** One drink as the pub reads it. `field` names the drink and its serving, and is how a sent price finds its row. */
export type BusinessDrink = { field: string; price: number };
/** A price this pub sent, newest first, one for each drink. */
export type SentPrice = { field: string; price: number; status: OperatorProposalStatus };
export type BusinessPrices = { drinks: BusinessDrink[]; sent: SentPrice[] };

export const BUSINESS_SERVINGS = ["Pint", "Half", "125 ml", "175 ml", "250 ml", "Bottle", "Single", "Double"] as const;

/** The proposal keeps 60 characters for this. */
const FIELD_MAX = 60;
const PRICE_MAX_GBP = 500;

export function drinkField(name: string, serving: string | null | undefined): string {
  const tail = serving ? `, ${serving.toLowerCase()}` : "";
  return `${name.trim().slice(0, FIELD_MAX - tail.length).trim()}${tail}`;
}

/** "6.2" and "£6.20" are 6.2. Anything that is not a price for one drink is null. */
export function readTypedPrice(value: string): number | null {
  const typed = value.trim().replace(/^£\s*/, "");
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(typed)) return null;
  const price = Number(typed);
  return price > 0 && price <= PRICE_MAX_GBP ? price : null;
}

/** A price goes to review as a correction, the one way a pub changes what we say about it. */
export function priceCorrection(field: string, price: number) {
  return { type: "correction" as const, payload: { field, body: formatGbp(price) } };
}

/** The price a correction carries, or null for a correction about anything else. */
export function correctionPrice(payload: { field?: string; body?: string }): number | null {
  return payload.field && payload.body?.startsWith("£") ? readTypedPrice(payload.body) : null;
}
