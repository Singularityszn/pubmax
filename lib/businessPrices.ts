import type { OperatorProposal, OperatorProposalStatus } from "@/lib/operatorProposals";
import { currencyForVenueId, currencySymbol, formatMoney, type PriceCurrency } from "@/lib/formatGbp";

/** One drink as the pub reads it. `field` names the drink and its serving, and is how a sent price finds its row. */
type BusinessDrink = { field: string; price: number };
/** A price this pub sent, newest first, one for each drink. */
export type SentPrice = { field: string; price: number; status: OperatorProposalStatus };
export type BusinessPrices = { drinks: BusinessDrink[]; sent: SentPrice[] };

export const BUSINESS_SERVINGS = ["Pint", "Half", "125 ml", "175 ml", "250 ml", "Bottle", "Single", "Double"] as const;

/** The proposal keeps 60 characters for this. */
const FIELD_MAX = 60;
const PRICE_MAX = 500;

export function drinkField(name: string, serving: string | null | undefined): string {
  const tail = serving ? `, ${serving.toLowerCase()}` : "";
  return `${name.trim().slice(0, FIELD_MAX - tail.length).trim()}${tail}`;
}

/** A bare number uses the pub's currency. An explicit symbol has to match. */
export function readTypedPrice(value: string, currency: PriceCurrency): number | null {
  const text = value.trim().replace(",", ".");
  const typed = text.startsWith(currencySymbol(currency)) ? text.slice(1).trimStart() : text;
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(typed)) return null;
  const price = Number(typed);
  return price > 0 && price <= PRICE_MAX ? price : null;
}

/** A price goes to review as a correction, the one way a pub changes what we say about it. */
export function priceCorrection(field: string, price: number, currency: PriceCurrency = "GBP") {
  return { type: "correction" as const, payload: { field, body: formatMoney(price, currency) } };
}

/** The price a correction carries, or null for a correction about anything else. */
export function correctionPrice(payload: { field?: string; body?: string }, venueId: string): number | null {
  const currency = currencyForVenueId(venueId);
  return payload.field && payload.body?.startsWith(currencySymbol(currency)) ? readTypedPrice(payload.body, currency) : null;
}

/** True when the pub has sent this price for this drink and we have not decided it yet. */
export function priceIsBeingChecked(
  corrections: readonly Pick<OperatorProposal, "status" | "payload">[],
  payload: { field?: string; body?: string },
  venueId: string,
): boolean {
  const price = correctionPrice(payload, venueId);
  return price !== null && corrections.some((sent) =>
    sent.status === "pending" && sent.payload.field === payload.field && correctionPrice(sent.payload, venueId) === price);
}
